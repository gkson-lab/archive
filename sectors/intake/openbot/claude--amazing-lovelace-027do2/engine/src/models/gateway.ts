// Every model call goes through here. You pick the model; the gateway finds its provider, turns the Think setting into
// what that provider understands, queues calls to the graphics card one at a time, and retries what can be retried.
// It also builds the list the model picker shows: local models with what fits on this PC, and cloud models once
// their key is set.
import type { Config, Provider } from '../config.ts';
import { CATALOG, catalogEntry, guessThinks, type Fit, type Hardware, fit, chooseContext } from '../hardware.ts';
import type { Ollama } from '../ollama.ts';
import type { Secrets } from '../secrets.ts';
import type { ChatMessage, Think, ToolDef } from '../types.ts';
import { Lane, sleep } from '../util.ts';
import { chatAnthropic, listClaudeModels } from './anthropic.ts';
import { chat, listModels, ProviderError, type ChatRequest, type ChatResult } from './provider.ts';

export interface ModelInfo {
  /** provider/id, the value stored on a chat: ollama/qwen3:8b, anthropic/claude-opus-5-5. */
  ref: string;
  provider: string;
  id: string;
  label: string;
  local: boolean;
  tools: boolean;
  vision: boolean;
  thinks: 'no' | 'hybrid' | 'always';
  /** Local models: downloaded in Ollama. Cloud models: their key is set. */
  ready: boolean;
  featured: boolean;
  fit?: Fit;
  about?: string;
  sizeGb?: number;
}

export interface CompleteRequest {
  model: string;
  messages: ChatMessage[];
  tools?: ToolDef[];
  toolChoice?: 'auto' | 'none';
  think: Think;
  signal?: AbortSignal;
  maxTokens?: number;
  onDelta?: (text: string) => void;
  onReasoning?: (text: string) => void;
  /** Told when a call is retried, and why. */
  onRetry?: (why: string) => void;
}
export interface CompleteResult extends ChatResult {
  model: string;
  provider: string;
  ms: number;
}

type Call = (req: ChatRequest) => Promise<ChatResult>;

/** OpenAI lists every model it has, speech and images included: only the chat models are shown, newest names first. */
function chatModels(p: Provider, ids: string[]): string[] {
  const chatty = p.api === 'openai' ? ids.filter((i) => /^(gpt-|o\d|chatgpt-)/.test(i) && !/audio|realtime|transcribe|tts|image|embedding|search|moderation|instruct|codex/.test(i)) : ids;
  return chatty.sort().reverse();
}

export class Gateway {
  private readonly lanes = new Map<string, Lane>();
  private cloudCache = new Map<string, { at: number; models: { id: string; label: string }[] }>();

  constructor(
    private readonly d: {
      config: Config;
      secrets: Secrets;
      ollama: Ollama;
      /** Replaced in tests. */
      call?: { openai?: Call; anthropic?: Call };
      fetch?: typeof fetch;
    },
  ) {
    d.secrets.onChange(() => (this.cloudCache = new Map()));
  }

  /** "ollama/qwen3:8b" -> ollama + qwen3:8b. A bare id, or one whose first part isn't a provider, is an Ollama model. */
  parse(ref: string): { provider: string; id: string } {
    const at = ref.indexOf('/');
    if (at > 0 && this.d.config.provider(ref.slice(0, at))) return { provider: ref.slice(0, at), id: ref.slice(at + 1) };
    return { provider: 'ollama', id: ref };
  }

  /** A model as a role file names it: qwen3:8b, anthropic/claude-opus-5-5, or just anthropic or openai. */
  resolve(name: string | undefined): string | null {
    if (!name || name === 'any' || name === 'undefined') return null;
    const p = this.d.config.provider(name);
    if (p) {
      const id = this.d.config.models.service_defaults[name];
      return id ? `${name}/${id}` : `${name}/`;
    }
    const { provider, id } = this.parse(name);
    return `${provider}/${id}`;
  }

  private lane(provider: string, local: boolean): Lane {
    let l = this.lanes.get(provider);
    if (!l) this.lanes.set(provider, (l = new Lane(local ? 1 : 4)));
    return l;
  }

  /** What the Think setting means for one provider and model, as fields of the request. */
  private thinkExtra(name: string, p: Provider, id: string, think: Think): Record<string, unknown> {
    if (p.local) {
      // gpt-oss always reasons; Think sets how much. Qwen3's thinking switches off entirely.
      if (/^gpt-oss/.test(id)) return { reasoning_effort: think === 'off' ? 'low' : think };
      const thinks = catalogEntry(id)?.thinks ?? guessThinks(id);
      return thinks === 'hybrid' && think === 'off' ? { reasoning_effort: 'none' } : {};
    }
    if (think === 'off') return {};
    if (p.api === 'openai') return /^(o\d|gpt-5)/.test(id) ? { reasoning_effort: think } : {};
    if (name === 'openrouter') return { reasoning: { effort: think } };
    return {};
  }

  async complete(req: CompleteRequest): Promise<CompleteResult> {
    const { provider: name, id } = this.parse(req.model);
    const p = this.d.config.provider(name);
    if (!p) throw new ProviderError(`there is no provider called ${name}`, 0, false);
    if (!id) throw new ProviderError(`no ${p.name} model is chosen. Pick one in the model menu.`, 0, false);
    const apiKey = p.key ? this.d.secrets.get(p.key) : null;
    if (p.key && !apiKey) throw new ProviderError(`no ${p.name} key is set. Add it in Connectors, Model keys.`, 401, false);
    const call: Call = p.api === 'anthropic' ? (this.d.call?.anthropic ?? ((r) => chatAnthropic(r, this.d.fetch))) : (this.d.call?.openai ?? ((r) => chat(r, this.d.fetch as never)));
    let think = req.think;
    let flipped = false;
    const started = Date.now();
    for (let attempt = 0; ; attempt++) {
      const r: ChatRequest = {
        // Ollama's address can change while openbot runs (another PC on your tailnet, set in Models).
        baseUrl: name === 'ollama' ? `${this.d.ollama.base}/v1` : p.base_url,
        apiKey,
        api: p.api,
        model: id,
        messages: req.messages,
        tools: req.tools,
        toolChoice: req.toolChoice,
        maxTokens: req.maxTokens,
        think,
        extra: p.api === 'anthropic' ? undefined : this.thinkExtra(name, p, id, think),
        timeoutMs: p.local ? 10 * 60_000 : 5 * 60_000,
        signal: req.signal,
        onDelta: req.onDelta,
        onReasoning: req.onReasoning,
      };
      try {
        const res = await this.lane(name, p.local).run(() => call(r));
        return { ...res, model: id, provider: name, ms: Date.now() - started };
      } catch (e) {
        if (!(e instanceof ProviderError) || req.signal?.aborted) throw e;
        // Local runtimes sometimes drop the tool call that follows a model's thinking, leaving an empty reply.
        // Asking again with thinking switched the other way usually mends it.
        if (e.kind === 'empty' && p.local && !flipped && catalogEntry(id)?.thinks !== 'no') {
          flipped = true;
          think = think === 'off' ? 'medium' : 'off';
          req.onRetry?.(`${e.message}; asking again with thinking ${think === 'off' ? 'off' : 'on'}`);
          continue;
        }
        if (!e.retryable || attempt >= 2) throw e;
        req.onRetry?.(e.message);
        await sleep(800 * (attempt + 1), req.signal);
      }
    }
  }

  /** What a model can do, for the chat loop: tools, images and thinking. */
  capabilities(ref: string): { tools: boolean; vision: boolean; thinks: ModelInfo['thinks']; local: boolean } {
    const { provider, id } = this.parse(ref);
    const p = this.d.config.provider(provider);
    if (p?.local) {
      const c = catalogEntry(id);
      return c ? { tools: c.tools, vision: c.vision, thinks: c.thinks, local: true } : { tools: true, vision: /llava|vision|gemma3|mistral-small3|qwen2\.5vl|minicpm-v/.test(id), thinks: guessThinks(id), local: true };
    }
    if (provider === 'anthropic') return { tools: true, vision: true, thinks: 'always', local: false };
    return { tools: true, vision: /gpt-4o|gpt-4\.1|gpt-5|o3|o4|vision|vl|claude|gemini/.test(id), thinks: /^(o\d|gpt-5)|reason|r1|think/.test(id) ? 'always' : 'no', local: false };
  }

  private async cloudModels(name: string, p: Provider): Promise<{ id: string; label: string }[]> {
    const key = p.key ? this.d.secrets.get(p.key) : null;
    if (!key) return [];
    const hit = this.cloudCache.get(name);
    if (hit && Date.now() - hit.at < 10 * 60_000) return hit.models;
    let models: { id: string; label: string }[];
    if (p.api === 'anthropic') models = await listClaudeModels(p.base_url, key, this.d.fetch);
    else {
      const ids = await listModels(p.base_url, key, this.d.fetch as never);
      models = chatModels(p, ids).map((i) => ({ id: i, label: i }));
    }
    this.cloudCache.set(name, { at: Date.now(), models });
    return models;
  }

  /**
   * Tries a key before it is kept, by listing the service's models with it. Returns the models it unlocks; throws
   * with the service's reason when the key doesn't work.
   */
  async checkKey(name: string, key: string): Promise<string[]> {
    const p = this.d.config.provider(name);
    if (!p || p.local || !p.key) throw new Error(`${name} doesn't take a key.`);
    if (p.api === 'anthropic') return (await listClaudeModels(p.base_url, key, this.d.fetch)).map((m) => m.label);
    if (name === 'openrouter') {
      // OpenRouter lists its models to anyone, so the key is checked on its own endpoint.
      const f = (this.d.fetch ?? fetch) as typeof fetch;
      const res = await f(`${p.base_url}/key`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10000) }).catch((e: Error) => {
        throw new Error(`couldn't reach OpenRouter: ${e.message}`);
      });
      if (!res.ok) throw new Error(res.status === 401 ? 'the key was refused (401)' : `HTTP ${res.status}`);
    }
    return chatModels(p, await listModels(p.base_url, key, this.d.fetch as never));
  }

  /** The model picker's list: featured first, then local models, then each cloud provider's. */
  async list(hw: Hardware | null, installed: string[] | null): Promise<{ models: ModelInfo[]; errors: string[] }> {
    const featured = new Set(this.d.config.models.featured);
    const context = hw ? chooseContext(hw) : 8192;
    const out: ModelInfo[] = [];
    const errors: string[] = [];
    const isInstalled = (id: string) => !!installed?.some((n) => n === id || n === `${id}:latest`);
    for (const c of CATALOG) {
      out.push({
        ref: `ollama/${c.id}`, provider: 'ollama', id: c.id, label: c.label, local: true, tools: c.tools, vision: c.vision, thinks: c.thinks,
        ready: isInstalled(c.id), featured: featured.has(`ollama/${c.id}`), fit: hw ? fit(hw, c, context) : undefined, about: c.good, sizeGb: c.weightsGb,
      });
    }
    // Models you pulled yourself that openbot doesn't know.
    for (const n of installed ?? []) {
      if (catalogEntry(n) || /embed/.test(n)) continue;
      const caps = this.capabilities(`ollama/${n}`);
      out.push({ ref: `ollama/${n}`, provider: 'ollama', id: n, label: n, ...caps, ready: true, featured: false, about: 'Downloaded by you' });
    }
    for (const [name, p] of Object.entries(this.d.config.models.providers)) {
      if (p.local) continue;
      try {
        for (const m of await this.cloudModels(name, p)) {
          const ref = `${name}/${m.id}`;
          out.push({ ref, provider: name, id: m.id, label: m.label, ...this.capabilities(ref), ready: true, featured: featured.has(ref) });
        }
      } catch (e) {
        errors.push(`${p.name}: ${(e as Error).message}`);
      }
    }
    const order = [...featured];
    out.sort((a, b) => {
      const fa = a.featured ? order.indexOf(a.ref) : Infinity;
      const fb = b.featured ? order.indexOf(b.ref) : Infinity;
      return fa - fb;
    });
    return { models: out, errors };
  }
}
