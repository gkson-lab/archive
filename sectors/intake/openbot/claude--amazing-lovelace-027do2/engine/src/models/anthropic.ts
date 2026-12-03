// Claude, through Anthropic's own Messages API and its official SDK. openbot keeps conversations in the
// chat-completions shape every other provider speaks; this module converts on the way in and out.
// Ported from Onyx Agents by GK Labs (MIT) and brought up to date:
//
// - The system prompt goes in `system`; tool results go back as `tool_result` blocks, all of a step's results in one
//   user message (splitting them teaches the model to stop calling tools in parallel).
// - An assistant turn Claude wrote is sent back exactly as Claude wrote it (kept in the message's `raw`). Claude 4.6
//   and later bind each thinking block to the conversation before it, so openbot keeps conversations append-only
//   and asks the API to drop, rather than refuse, a block whose history changed (a personality switched mid-chat,
//   say): `thinking.block_binding.prefix_mismatch_behavior: "drop_block"`.
// - Thinking is adaptive (Claude decides when and how much) with readable summaries streamed as the reasoning, and
//   its depth set through `effort` by the Think setting. Older models take a thinking budget instead.
// - No temperature: current models refuse sampling settings.
// - Answers stream, and tool input streams as it is written (eager input streaming). The chat loop checks every
//   tool's arguments before running it, which that needs, and a tool call cut off by a refusal or the length limit
//   is never run.
// - On the models that support it, a declined request is handed to another Claude model by the API itself
//   (server-side fallbacks); a refusal that stands is an error.
import Anthropic from '@anthropic-ai/sdk';
import type { ChatMessage, Part, ToolCall, ToolDef } from '../types.ts';
import { textOf } from '../types.ts';
import { ProviderError, type ChatRequest, type ChatResult } from './provider.ts';

type Block = Anthropic.Beta.BetaContentBlock;
type BlockParam = Anthropic.Beta.BetaContentBlockParam;
type MessageParam = Anthropic.Beta.BetaMessageParam;

/** What an assistant turn from Claude keeps for replay: its content blocks, as they came. */
export interface ClaudeRaw {
  anthropic: Block[];
}
export const isClaudeRaw = (raw: unknown): raw is ClaudeRaw => !!raw && Array.isArray((raw as ClaudeRaw).anthropic);

/** Claude 4.6 and later take adaptive thinking and effort; older models take a thinking budget. */
const ADAPTIVE = /^claude-(fable|mythos|opus-5|opus-4-[6-9]|sonnet-5|sonnet-4-6|haiku-5)/;
/** The models whose refusals the API can hand to another Claude model itself. */
const SERVER_FALLBACK = /^claude-(fable-5-[12]|mythos-5-[12]|opus-5-5|opus-5$|sonnet-5-5)/;
const BINDING_BETA = 'thinking-binding-controls-2026-08-01';
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

export const isAdaptive = (model: string): boolean => ADAPTIVE.test(model);

/** The most a reply may use. Adaptive thinking counts against it, so it is generous; streaming keeps it safe. */
function maxTokensFor(model: string, asked?: number): number {
  const cap = /^claude-3/.test(model) ? 8192 : /^claude-opus-4(-[01])?(-|$)/.test(model) ? 32000 : 64000;
  return Math.min(cap, Math.max(asked ?? cap, 4096));
}

/**
 * The blocks of an earlier assistant turn, as they must be sent back. After a mid-answer fallback (a `fallback` block
 * in the content), only the text before the last such block is kept: the thinking and tool calls there belong to the
 * model that declined. The `fallback` block stays where it was, and everything after it is kept.
 */
export function echoable(content: Block[]): BlockParam[] {
  let boundary = -1;
  content.forEach((b, i) => (b.type === 'fallback' ? (boundary = i) : null));
  return content.filter((b, i) => i >= boundary || b.type === 'text') as unknown as BlockParam[];
}

/** The tool calls to run: those of the model that finished the turn (after any fallback block). */
function toolUses(content: Block[]): Anthropic.Beta.BetaToolUseBlock[] {
  let boundary = -1;
  content.forEach((b, i) => (b.type === 'fallback' ? (boundary = i) : null));
  return content.filter((b, i): b is Anthropic.Beta.BetaToolUseBlock => i > boundary && b.type === 'tool_use');
}

function parseArgs(text: string): unknown {
  try {
    return JSON.parse(text || '{}');
  } catch {
    return {};
  }
}

function userParts(content: ChatMessage['content']): BlockParam[] {
  if (content == null) return [];
  if (typeof content === 'string') return content.trim() ? [{ type: 'text', text: content }] : [];
  return content.flatMap((p: Part): BlockParam[] => {
    if (p.type === 'text') return p.text.trim() ? [{ type: 'text', text: p.text }] : [];
    return [{ type: 'image', source: { type: 'base64', media_type: p.mime as 'image/png', data: p.data } }];
  });
}

/** openbot's messages as Claude's: the system prompt apart, tool results as blocks, Claude's own turns as it wrote them. */
export function toClaude(messages: ChatMessage[]): { system: string; messages: MessageParam[] } {
  const system: string[] = [];
  const out: MessageParam[] = [];
  /** Appends to the last user message, or starts one: tool results and what follows them share a turn. */
  const userBlocks = (): BlockParam[] => {
    const last = out[out.length - 1];
    if (last?.role === 'user' && Array.isArray(last.content)) return last.content as BlockParam[];
    const blocks: BlockParam[] = [];
    out.push({ role: 'user', content: blocks } as MessageParam);
    return blocks;
  };
  for (const m of messages) {
    const text = textOf(m.content).trim();
    if (m.role === 'system') {
      // Leading system messages are the system prompt; a later one is passed along as a note in the conversation.
      if (!out.length) system.push(textOf(m.content));
      else if (text) userBlocks().push({ type: 'text', text: `[Note from openbot] ${text}` });
    } else if (m.role === 'user') {
      userBlocks().push(...userParts(m.content));
    } else if (m.role === 'tool') {
      userBlocks().push({ type: 'tool_result', tool_use_id: m.tool_call_id ?? '', content: text || '(no output)' });
    } else if (isClaudeRaw(m.raw)) {
      out.push({ role: 'assistant', content: echoable(m.raw.anthropic) } as MessageParam);
    } else {
      // A turn another model wrote (the person switched models mid-chat): its text and tool calls, rebuilt.
      const blocks: BlockParam[] = [];
      if (text) blocks.push({ type: 'text', text });
      for (const c of m.tool_calls ?? []) blocks.push({ type: 'tool_use', id: c.id, name: c.function.name, input: parseArgs(c.function.arguments) as Record<string, unknown> });
      if (blocks.length) out.push({ role: 'assistant', content: blocks } as MessageParam);
    }
  }
  // The conversation must open with the person.
  if (out[0]?.role === 'assistant') out.unshift({ role: 'user', content: '(The conversation so far.)' } as MessageParam);
  return { system: system.join('\n\n'), messages: out };
}

function toolsFor(defs: ToolDef[] | undefined): Anthropic.Beta.BetaTool[] | undefined {
  if (!defs?.length) return undefined;
  return defs.map((d) => ({
    name: d.function.name,
    description: d.function.description,
    input_schema: d.function.parameters as Anthropic.Beta.BetaTool.InputSchema,
    eager_input_streaming: true,
  }));
}

/** The request for one call: thinking, effort and the betas the model takes. Exported for the tests. */
export function claudeParams(req: ChatRequest): Anthropic.Beta.MessageCreateParamsStreaming {
  const { system, messages } = toClaude(req.messages);
  const tools = toolsFor(req.tools);
  const adaptive = isAdaptive(req.model);
  const betas: string[] = [];
  const params: Record<string, unknown> = {
    model: req.model,
    max_tokens: maxTokensFor(req.model, req.maxTokens),
    system,
    messages,
    // The system prompt and tools stay the same for a whole chat: cached after the first turn, so later turns cost less.
    cache_control: { type: 'ephemeral' },
    stream: true,
  };
  const think = req.think ?? 'medium';
  if (adaptive) {
    // Thinking can't be switched off on current models, so "off" means the least of it.
    params.thinking = { type: 'adaptive', display: 'summarized', block_binding: { prefix_mismatch_behavior: 'drop_block' } };
    params.output_config = { effort: think === 'off' ? 'low' : think };
    betas.push(BINDING_BETA);
  } else if (think !== 'off') {
    // Older models: thinking only when asked for, with a budget, and effort only where it exists (Opus 4.5).
    const budget = { low: 2048, medium: 8192, high: 16000 }[think];
    params.thinking = { type: 'enabled', budget_tokens: budget };
    params.max_tokens = Math.max(Number(params.max_tokens), budget + 8192);
    if (/^claude-opus-4-5/.test(req.model)) params.output_config = { effort: think };
  }
  if (tools) {
    params.tools = tools;
    params.tool_choice = { type: req.toolChoice === 'none' ? 'none' : 'auto' };
  }
  if (SERVER_FALLBACK.test(req.model)) {
    params.fallbacks = 'default';
    betas.push(FALLBACK_BETA);
  }
  if (betas.length) params.betas = betas;
  return params as unknown as Anthropic.Beta.MessageCreateParamsStreaming;
}

/** An error from the SDK, as openbot's: whether trying again could help, and a message a person can act on. */
function failure(e: unknown, req: Pick<ChatRequest, 'model' | 'timeoutMs' | 'signal'>): ProviderError {
  if (req.signal?.aborted) return new ProviderError('stopped', 499, false);
  if (e instanceof Anthropic.APIUserAbortError || e instanceof Anthropic.APIConnectionTimeoutError) return new ProviderError(`no answer within ${Math.round(req.timeoutMs / 1000)} s`, 0, true);
  if (e instanceof Anthropic.APIConnectionError) return new ProviderError(`could not reach Anthropic: ${e.message}`, 0, true);
  if (e instanceof Anthropic.AuthenticationError) return new ProviderError('Anthropic refused the API key (401). Check it in Connectors, Model keys.', 401, false);
  if (e instanceof Anthropic.PermissionDeniedError) return new ProviderError(`Anthropic: this key may not use ${req.model} (403)`, 403, false);
  if (e instanceof Anthropic.NotFoundError) return new ProviderError(`Anthropic has no model called ${req.model} (404)`, 404, false);
  if (e instanceof Anthropic.RateLimitError) return new ProviderError('Anthropic: rate limit reached (429). Wait a moment and try again.', 429, true);
  if (e instanceof Anthropic.InternalServerError) return new ProviderError(`Anthropic: server error or busy (${e.status})`, e.status ?? 500, true);
  if (e instanceof Anthropic.APIError) {
    const status = e.status ?? 0;
    // 402: no credit left on the account. Neither it nor a bad request will go better a second time.
    const why = status === 402 ? 'the Anthropic account has no credit left' : e.message.slice(0, 300);
    return new ProviderError(`Anthropic (${status}): ${why}`, status, status === 408 || status === 409);
  }
  // A tool call whose input could not be read at all (it streams as it is written): asking again usually mends it.
  return new ProviderError(`the reply from Claude could not be read: ${(e as Error).message}`, 0, true);
}

/** One call to Claude. Always streamed: long answers would otherwise outlast an HTTP request's time limit. */
export async function chatAnthropic(req: ChatRequest, fetchImpl?: typeof fetch): Promise<ChatResult> {
  if (!req.apiKey) throw new ProviderError('no Anthropic API key is set. Add one in Connectors, Model keys.', 401, false);
  const client = new Anthropic({ apiKey: req.apiKey, baseURL: req.baseUrl, maxRetries: 0, ...(fetchImpl ? { fetch: fetchImpl } : {}) });
  const params = claudeParams(req);
  const timeout = AbortSignal.timeout(req.timeoutMs);
  const signal = req.signal ? AbortSignal.any([req.signal, timeout]) : timeout;
  let msg: Anthropic.Beta.BetaMessage;
  try {
    const stream = client.beta.messages.stream(params, { signal, timeout: req.timeoutMs });
    if (req.onDelta) stream.on('text', (delta) => req.onDelta!(delta));
    if (req.onReasoning) stream.on('thinking', (delta) => req.onReasoning!(delta));
    msg = await stream.finalMessage();
  } catch (e) {
    throw failure(e, req);
  }

  const u = msg.usage;
  // Cached input is counted in full, so the usage shown errs on the high side.
  const usage = { input: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), output: u.output_tokens ?? 0, estimated: false };
  if (msg.stop_reason === 'refusal') {
    const category = msg.stop_details?.category;
    throw new ProviderError(`Claude declined to answer${category ? ` (${category})` : ''}`, 200, false);
  }
  const uses = toolUses(msg.content);
  // A tool call cut off at the length limit can still look complete: it is never run.
  if (msg.stop_reason === 'max_tokens' && uses.length) throw new ProviderError('Claude was cut off at the length limit in the middle of a tool call', 200, true);
  const content = msg.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text').map((b) => b.text).join('').trim();
  const reasoning = msg.content.filter((b): b is Anthropic.Beta.BetaThinkingBlock => b.type === 'thinking').map((b) => b.thinking).join('\n').trim();
  const toolCalls: ToolCall[] = uses.map((b) => ({ id: b.id, type: 'function', function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) } }));
  if (!content && !toolCalls.length) throw new ProviderError('the reply was empty', 200, true, 'empty', usage.output);
  const finish = msg.stop_reason === 'tool_use' ? 'tool_calls' : msg.stop_reason === 'max_tokens' ? 'length' : 'stop';
  return { content, reasoning, toolCalls, finish, usage, raw: { anthropic: msg.content } satisfies ClaudeRaw };
}

/** The models the key can use, newest first: a free call that also checks the key works. */
export async function listClaudeModels(baseUrl: string, apiKey: string, fetchImpl?: typeof fetch): Promise<{ id: string; label: string }[]> {
  const client = new Anthropic({ apiKey, baseURL: baseUrl, maxRetries: 1, ...(fetchImpl ? { fetch: fetchImpl } : {}) });
  const out: { id: string; label: string }[] = [];
  try {
    for await (const m of client.models.list({ limit: 100 })) out.push({ id: m.id, label: m.display_name || m.id });
  } catch (e) {
    throw failure(e, { model: 'models', timeoutMs: 15000 });
  }
  return out;
}
