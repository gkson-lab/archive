// The engine, put together: settings files, the database, models, agents, memory, tools, connectors and chats.
import { Updater } from './update.ts';
import { OpenRouterSignIn } from './openrouter.ts';
import { join } from 'node:path';
import { Approvals } from './approvals.ts';
import { Chats } from './chat.ts';
import { Config } from './config.ts';
import { Store } from './db.ts';
import { chooseContext, detect, type Hardware } from './hardware.ts';
import { Memory, type Embed } from './memory.ts';
import { Gateway } from './models/gateway.ts';
import type { ChatRequest, ChatResult } from './models/provider.ts';
import { Ollama } from './ollama.ts';
import { Roles } from './roles.ts';
import { Secrets } from './secrets.ts';
import { delegate, memorySave, memorySearch } from './tools/builtin.ts';
import { fileTools } from './tools/files.ts';
import { Connectors } from './tools/mcp.ts';
import { shellTool } from './tools/shell.ts';
import type { Tool } from './tools/types.ts';
import { webFetch, webSearch, type WebDeps } from './tools/web.ts';
import type { RemoteControl } from './remote.ts';
import { tailscaleStatus, type TailscaleStatus } from './tailscale.ts';
import type { EngineEvent } from './types.ts';

export const VERSION = '0.1.0';

export interface EngineOptions {
  /** The data folder. Null keeps everything in memory (tests). */
  dataDir: string | null;
  secrets?: Secrets;
  fetch?: typeof fetch;
  /** Asks the desktop app to keep a secret in the OS keychain. */
  persist?: (name: string, value: string | null) => void;
  /** Known hardware; detected when not given. Null: unknown. */
  hardware?: Hardware | null;
  /** Replace the model calls (tests). */
  calls?: { openai?: (r: ChatRequest) => Promise<ChatResult>; anthropic?: (r: ChatRequest) => Promise<ChatResult> };
  /** Replace the web lookups (tests). */
  web?: Partial<WebDeps>;
  /** Replace asking the tailscale tool (tests). */
  tailscale?: () => Promise<TailscaleStatus>;
  /** Point the OpenRouter sign-in elsewhere (tests). */
  openrouter?: { authUrl?: string; keysUrl?: string };
  /** Replace the updater (tests). */
  updater?: Updater;
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1', '0.0.0.0']);

export class Engine {
  readonly config: Config;
  readonly store: Store;
  readonly secrets: Secrets;
  readonly ollama: Ollama;
  readonly gateway: Gateway;
  readonly openrouter: OpenRouterSignIn;
  readonly updater: Updater;
  readonly roles: Roles;
  readonly memory: Memory;
  readonly approvals = new Approvals();
  readonly connectors: Connectors;
  readonly chats: Chats;
  readonly web: WebDeps;
  hardware: Hardware | null = null;
  /** The port the local API listens on, once it does. */
  port = 0;
  private readonly listeners = new Set<(e: EngineEvent) => void>();
  private installedCache: { at: number; names: string[] | null } | null = null;
  private embedDownUntil = 0;
  private builtins: Tool[];
  /** The context length the running local model actually has, when Ollama has said. */
  knownContext: number | null = null;
  /** Using openbot from other devices over Tailscale; set up once the API is served (server.ts). */
  remote: RemoteControl | null = null;
  readonly fetch: typeof fetch;
  /** Ollama's address from models.yaml: normally this PC. */
  private readonly defaultOllama: string;

  constructor(private readonly o: EngineOptions) {
    this.config = new Config(o.dataDir);
    this.store = new Store(o.dataDir ? join(o.dataDir, 'openbot.db') : ':memory:');
    this.secrets = o.secrets ?? new Secrets();
    this.fetch = o.fetch ?? fetch;
    this.defaultOllama = (this.config.provider('ollama')?.base_url ?? 'http://127.0.0.1:11434/v1').replace(/\/v1\/?$/, '');
    this.ollama = new Ollama(this.defaultOllama, o.fetch);
    const savedOllama = this.store.setting<string | null>('ollama.url', null);
    if (savedOllama) this.setOllamaUrl(savedOllama);
    this.gateway = new Gateway({ config: this.config, secrets: this.secrets, ollama: this.ollama, call: o.calls, fetch: o.fetch });
    this.openrouter = new OpenRouterSignIn({ fetch: o.fetch, ...o.openrouter });
    this.updater = o.updater ?? new Updater({ version: VERSION, fetch: o.fetch });
    this.roles = new Roles({ config: this.config, store: this.store });
    this.memory = new Memory({ store: this.store, embed: this.embed });
    this.web = { secrets: this.secrets, fetch: o.fetch, ...o.web };
    this.connectors = new Connectors({
      config: this.config,
      store: this.store,
      secrets: this.secrets,
      persist: o.persist ?? (() => {}),
      emit: (e) => this.emit(e),
      callbackUrl: () => `http://127.0.0.1:${this.port}/oauth/callback`,
    });
    const agents = () => this.roles.list().map((r) => ({ id: r.id, name: r.name, job: r.job }));
    this.builtins = [webSearch(this.web), webFetch(this.web), memorySave(this.memory), memorySearch(this.memory), delegate(agents), ...fileTools(), shellTool()];
    this.chats = new Chats({
      config: this.config,
      store: this.store,
      secrets: this.secrets,
      roles: this.roles,
      memory: this.memory,
      gateway: this.gateway,
      approvals: this.approvals,
      tools: () => this.tools(),
      web: this.web,
      installed: () => this.installed(),
      localContext: () => this.knownContext ?? (this.localHardware ? chooseContext(this.localHardware) : 8192),
    });
    if (o.hardware !== undefined) this.hardware = o.hardware;
  }

  async start(): Promise<void> {
    this.store.dropUnkeptComparisons();
    if (this.o.hardware === undefined) this.hardware = await detect().catch(() => null);
    this.connectors.start();
  }

  async close(): Promise<void> {
    this.remote?.stop();
    for (const c of this.store.chats()) this.chats.stop(c.id);
    await this.connectors.close();
    this.store.close();
  }

  /** Points openbot at another Ollama (a PC with a bigger graphics card on your tailnet, say); null for this PC's. */
  setOllamaUrl(url: string | null): void {
    const base = (url?.trim() || this.defaultOllama).replace(/\/+$/, '').replace(/\/v1$/, '');
    if (base === this.ollama.base) return;
    this.ollama.base = base;
    this.installedCache = null;
    this.knownContext = null;
  }

  /** Whether the models run on another PC, so this PC's graphics card says nothing about what fits. */
  get ollamaRemote(): boolean {
    try {
      return !LOCAL_HOSTS.has(new URL(this.ollama.base).hostname);
    } catch {
      return false;
    }
  }

  /** This PC's hardware when it runs the models; null when another PC does. */
  get localHardware(): Hardware | null {
    return this.ollamaRemote ? null : this.hardware;
  }

  /** Sets a secret and asks the desktop app to keep it in the OS keychain. */
  persistSecret(name: string, value: string | null): void {
    this.secrets.set(name, value);
    this.o.persist?.(name, value);
  }

  /** How this PC is connected to Tailscale. */
  tailscale(): Promise<TailscaleStatus> {
    return (this.o.tailscale ?? tailscaleStatus)();
  }

  tools(): Tool[] {
    return [...this.builtins, ...this.connectors.tools()];
  }

  /** Events that aren't about one chat: connector status, sign-in addresses, downloads. */
  emit(e: EngineEvent): void {
    for (const l of this.listeners) l(e);
  }
  onEvent(l: (e: EngineEvent) => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  /** The models downloaded in Ollama (null when it isn't running), asked at most every few seconds. */
  async installed(fresh = false): Promise<string[] | null> {
    if (!fresh && this.installedCache && Date.now() - this.installedCache.at < 5000) return this.installedCache.names;
    const names = await this.ollama
      .installed()
      .then((l) => l.map((m) => m.name))
      .catch(() => null);
    this.installedCache = { at: Date.now(), names };
    return names;
  }

  /** Embeddings for memory from the small local model. Null when it isn't there: recall then matches words. */
  readonly embed: Embed = async (texts, kind) => {
    const ref = this.config.models.embeddings;
    if (!ref || Date.now() < this.embedDownUntil) return null;
    const { provider, id } = this.gateway.parse(ref);
    if (provider !== 'ollama') return null;
    // nomic-embed-text wants to be told whether it reads a question or something to find.
    const prefix = /nomic/.test(id) ? (kind === 'query' ? 'search_query: ' : 'search_document: ') : '';
    try {
      const v = await this.ollama.embed(id, texts.map((t) => prefix + t));
      return v.length === texts.length ? v : null;
    } catch {
      this.embedDownUntil = Date.now() + 60_000;
      return null;
    }
  };
}
