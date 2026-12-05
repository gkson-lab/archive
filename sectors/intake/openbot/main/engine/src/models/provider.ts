// One client for every provider that speaks the OpenAI chat-completions API: Ollama on this PC, OpenAI itself and
// OpenRouter. Claude speaks Anthropic's own API: see anthropic.ts. Tool calls are the models' own, passed through as
// they come; nothing is parsed out of prose.
// Ported from Onyx Agents by GK Labs (MIT), with images and streamed reasoning added.
import type { ChatMessage, Part, Think, ToolCall, ToolDef, Usage } from '../types.ts';
import { textOf } from '../types.ts';

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; text(): Promise<string>; body?: ReadableStream<Uint8Array> | null }>;

export interface ChatRequest {
  baseUrl: string;
  apiKey: string | null;
  /** Which dialect. OpenAI's own wants max_completion_tokens and no temperature. */
  api?: 'openai-compatible' | 'openai' | 'anthropic';
  model: string;
  messages: ChatMessage[];
  tools?: ToolDef[];
  toolChoice?: 'auto' | 'none';
  maxTokens?: number;
  /** How hard to think. Claude reads it here; for the others the gateway turns it into `extra` fields. */
  think?: Think;
  /** Provider-specific fields added to the request body (reasoning_effort and the like). */
  extra?: Record<string, unknown>;
  timeoutMs: number;
  signal?: AbortSignal;
  /** Called with each piece of the answer as it arrives. When given, the reply is streamed. */
  onDelta?: (text: string) => void;
  /** Called with each piece of the model's reasoning as it arrives. */
  onReasoning?: (text: string) => void;
}
export interface ChatResult {
  content: string;
  reasoning: string;
  toolCalls: ToolCall[];
  finish: string;
  usage: Usage;
  /** The assistant turn as the provider wrote it, to send back unchanged (Claude's content blocks). */
  raw?: unknown;
}

export class ProviderError extends Error {
  /** kind "empty": the reply had nothing in it, though the model may have written something (`generated` tokens). */
  constructor(
    message: string,
    public readonly status: number,
    public readonly retryable: boolean,
    public readonly kind?: 'empty',
    public readonly generated?: number,
  ) {
    super(message);
  }
}

// About four characters to a token: only used when a provider doesn't report usage, and marked as an estimate.
const estimate = (text: string): number => Math.ceil(text.length / 4);

/** Qwen writes its thinking inside <think> tags when served by some runtimes: kept apart from the answer. */
export function splitThinking(text: string): { content: string; reasoning: string } {
  let reasoning = '';
  const content = text.replace(/<think>([\s\S]*?)(?:<\/think>|$)/g, (_, r: string) => ((reasoning += r), '')).trim();
  return { content, reasoning: reasoning.trim() };
}

/** A message as chat-completions wants it: images as data URLs, and no other provider's raw content. */
function wire(m: ChatMessage): Record<string, unknown> {
  const { raw: _raw, ...rest } = m;
  if (!Array.isArray(m.content)) return rest;
  return {
    ...rest,
    content: m.content.map((p: Part) => (p.type === 'text' ? { type: 'text', text: p.text } : { type: 'image_url', image_url: { url: `data:${p.mime};base64,${p.data}` } })),
  };
}

export async function chat(req: ChatRequest, fetchImpl: FetchLike = fetch as unknown as FetchLike): Promise<ChatResult> {
  const stream = !!(req.onDelta || req.onReasoning);
  const body: Record<string, unknown> = { model: req.model, messages: req.messages.map(wire), stream, ...(req.extra ?? {}) };
  // "No tool calls" is sent as no tools at all: some runtimes (Ollama) call a tool they are offered anyway.
  if (req.tools?.length && req.toolChoice !== 'none') {
    body.tools = req.tools;
    body.tool_choice = 'auto';
  }
  // OpenAI's current models take max_completion_tokens (max_tokens is refused).
  if (req.maxTokens) body[req.api === 'openai' ? 'max_completion_tokens' : 'max_tokens'] = req.maxTokens;
  if (stream) body.stream_options = { include_usage: true };
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (req.apiKey) headers.authorization = `Bearer ${req.apiKey}`;

  const timeout = AbortSignal.timeout(req.timeoutMs);
  const signal = req.signal ? AbortSignal.any([req.signal, timeout]) : timeout;
  let res;
  try {
    res = await fetchImpl(`${req.baseUrl}/chat/completions`, { method: 'POST', headers, body: JSON.stringify(body), signal });
  } catch (e) {
    if (req.signal?.aborted) throw new ProviderError('stopped', 499, false);
    const name = (e as Error).name;
    throw new ProviderError(name === 'TimeoutError' || name === 'AbortError' ? `no answer within ${Math.round(req.timeoutMs / 1000)} s` : `could not reach ${req.baseUrl}: ${(e as Error).message}`, 0, true);
  }
  if (!res.ok) {
    const text = (await res.text().catch(() => '')).slice(0, 300);
    // Rate limits and server errors may pass; a bad request or a bad key will fail the same way again.
    throw new ProviderError(`HTTP ${res.status}${text ? `: ${text}` : ''}`, res.status, res.status === 429 || res.status === 408 || res.status >= 500);
  }
  const promptText = req.messages.map((m) => textOf(m.content)).join('\n');

  if (!stream) {
    let data: any;
    try {
      data = JSON.parse(await res.text());
    } catch {
      throw new ProviderError('the reply was not JSON', res.status, true);
    }
    const msg = data?.choices?.[0]?.message;
    if (!msg) throw new ProviderError('the reply had no message in it', res.status, true);
    const split = splitThinking(String(msg.content ?? ''));
    const reasoning = String(msg.reasoning_content ?? msg.reasoning ?? '') || split.reasoning;
    const u = data.usage;
    // An answer with nothing in it is not an answer, even after some thinking.
    if (!split.content && !msg.tool_calls?.length) throw new ProviderError('the reply was empty', res.status, true, 'empty', Number(u?.completion_tokens ?? 0));
    return {
      content: split.content,
      reasoning,
      toolCalls: (msg.tool_calls ?? []).map((t: any, i: number) => ({
        id: String(t.id ?? `call_${i}`),
        type: 'function' as const,
        function: { name: String(t.function?.name ?? ''), arguments: typeof t.function?.arguments === 'string' ? t.function.arguments : JSON.stringify(t.function?.arguments ?? {}) },
      })),
      finish: String(data.choices[0].finish_reason ?? 'stop'),
      usage: u ? { input: Number(u.prompt_tokens ?? 0), output: Number(u.completion_tokens ?? 0), estimated: false } : { input: estimate(promptText), output: estimate(split.content + reasoning), estimated: true },
    };
  }

  // Streaming: server-sent events, one JSON object per "data:" line.
  if (!res.body) throw new ProviderError('the reply had no body to stream', res.status, true);
  const decoder = new TextDecoder();
  let buffer = '';
  let raw = '';
  let reasoning = '';
  let finish = 'stop';
  let usage: Usage | null = null;
  let inThink = false;
  const calls: ToolCall[] = [];
  const say = (t: string) => t && req.onDelta?.(t);
  const think = (t: string) => t && req.onReasoning?.(t);
  // Text inside <think> tags is reasoning; everything else is the answer.
  const emit = (piece: string) => {
    raw += piece;
    let rest = piece;
    while (rest) {
      if (inThink) {
        const end = rest.indexOf('</think>');
        if (end < 0) return think(rest);
        think(rest.slice(0, end));
        inThink = false;
        rest = rest.slice(end + 8);
      } else {
        const start = rest.indexOf('<think>');
        if (start < 0) return say(rest);
        say(rest.slice(0, start));
        inThink = true;
        rest = rest.slice(start + 7);
      }
    }
  };
  const handle = (line: string) => {
    if (!line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    let j: any;
    try {
      j = JSON.parse(payload);
    } catch {
      return;
    }
    if (j.usage) usage = { input: Number(j.usage.prompt_tokens ?? 0), output: Number(j.usage.completion_tokens ?? 0), estimated: false };
    const choice = j.choices?.[0];
    if (!choice) return;
    if (choice.finish_reason) finish = String(choice.finish_reason);
    const d = choice.delta ?? {};
    const r = d.reasoning_content ?? d.reasoning;
    if (r) {
      reasoning += String(r);
      think(String(r));
    }
    if (d.content) emit(String(d.content));
    for (const t of d.tool_calls ?? []) {
      const i = Number(t.index ?? 0);
      const c = (calls[i] ??= { id: '', type: 'function', function: { name: '', arguments: '' } });
      if (t.id) c.id = String(t.id);
      if (t.function?.name) c.function.name += String(t.function.name);
      if (t.function?.arguments) c.function.arguments += typeof t.function.arguments === 'string' ? t.function.arguments : JSON.stringify(t.function.arguments);
    }
  };
  try {
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(chunk, { stream: true });
      let at;
      while ((at = buffer.indexOf('\n')) >= 0) {
        handle(buffer.slice(0, at).trim());
        buffer = buffer.slice(at + 1);
      }
    }
    if (buffer.trim()) handle(buffer.trim());
  } catch (e) {
    if (req.signal?.aborted) throw new ProviderError('stopped', 499, false);
    throw new ProviderError(`the stream broke off: ${(e as Error).message}`, 0, true);
  }
  const split = splitThinking(raw);
  const toolCalls = calls.filter(Boolean).map((c, i) => ({ ...c, id: c.id || `call_${i}` }));
  const allReasoning = reasoning || split.reasoning;
  if (!split.content && !toolCalls.length) throw new ProviderError(allReasoning ? 'the model thought but gave no answer' : 'the reply was empty', res.status, true, 'empty', (usage as Usage | null)?.output ?? 0);
  return { content: split.content, reasoning: allReasoning, toolCalls, finish, usage: usage ?? { input: estimate(promptText), output: estimate(raw + reasoning), estimated: true } };
}

/** The model IDs a provider says it has. */
export async function listModels(baseUrl: string, apiKey: string | null, fetchImpl: FetchLike = fetch as unknown as FetchLike): Promise<string[]> {
  const headers: Record<string, string> = {};
  if (apiKey) headers.authorization = `Bearer ${apiKey}`;
  let res;
  try {
    res = await fetchImpl(`${baseUrl}/models`, { method: 'GET', headers, signal: AbortSignal.timeout(10000) });
  } catch (e) {
    throw new ProviderError(`could not reach ${baseUrl}: ${(e as Error).message}`, 0, true);
  }
  if (!res.ok) throw new ProviderError(res.status === 401 ? 'the key was refused (401)' : `HTTP ${res.status}`, res.status, false);
  const data = JSON.parse(await res.text());
  return (data.data ?? []).map((m: any) => String(m.id));
}
