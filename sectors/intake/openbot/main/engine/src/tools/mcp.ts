// Connectors: tools from other services through MCP (the Model Context Protocol). A connector runs a program on this
// PC (stdio) or talks to a server (http). Each connector's tools reach an agent as <connector>__<tool>, and every call
// is checked against the agent's permission for that connector (connector:<id>, or its connectors setting).
// Ported from Onyx Agents by GK Labs (MIT), with OAuth sign-in and the registry catalog added.
import { randomBytes } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { z } from 'zod';
import type { Config } from '../config.ts';
import type { Store } from '../db.ts';
import type { Secrets } from '../secrets.ts';
import type { Emit } from '../types.ts';
import { cut, InputError } from '../util.ts';
import type { Tool } from './types.ts';

export const ConnectorConfig = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,40}$/, 'lower-case letters, digits and dashes, starting with a letter'),
  name: z.string().trim().min(1).max(60),
  category: z.string().default('other'),
  about: z.string().max(600).default(''),
  transport: z.enum(['stdio', 'http', 'sse']),
  command: z.string().optional(),
  args: z.array(z.string()).default([]),
  env: z.record(z.string(), z.string()).default({}),
  url: z.string().optional(),
  headers: z.record(z.string(), z.string()).default({}),
  auth: z.enum(['none', 'token', 'oauth']).default('none'),
  token_help: z.string().optional(),
  needs: z.string().optional(),
  /** pinned: comes with openbot and was tried. registry: found in the MCP registry, not checked by openbot. */
  source: z.enum(['pinned', 'registry', 'custom']).default('custom'),
  enabled: z.boolean().default(false),
  /** What {folders} and {file} in the arguments become. */
  folders: z.array(z.string()).default([]),
  file: z.string().optional(),
});
export type ConnectorConfig = z.infer<typeof ConnectorConfig>;

export type ConnectorStatus = 'off' | 'connecting' | 'ready' | 'needs-key' | 'needs-sign-in' | 'error';
export interface ConnectorView extends ConnectorConfig {
  status: ConnectorStatus;
  error?: string;
  tools: { name: string; description: string }[];
  /** Secrets it needs that aren't set. */
  missing: string[];
}

interface McpTool {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
}
interface Live {
  client: Client;
  tools: McpTool[];
}

/** The secret that holds a connector's token. */
export const tokenSecret = (id: string) => `connector:${id}`;
const oauthSecret = (id: string) => `connector:${id}:oauth`;

/** Tool names models accept: letters, digits, _ and -, at most 64 characters. */
export function exposedName(connector: string, tool: string): string {
  return `${connector.replace(/-/g, '_')}__${tool}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
}

/** Signs in to a connector through the browser and keeps its tokens with openbot's other secrets. */
class SignIn implements OAuthClientProvider {
  private verifier = '';
  lastState = '';
  constructor(
    private readonly id: string,
    private readonly redirect: string,
    private readonly secrets: Secrets,
    private readonly persist: (name: string, value: string | null) => void,
    private readonly onUrl: (url: URL) => void,
  ) {}
  private load(): { redirect?: string; client?: any; tokens?: any } {
    try {
      return JSON.parse(this.secrets.get(oauthSecret(this.id)) ?? '{}');
    } catch {
      return {};
    }
  }
  private save(v: object | null) {
    const s = v ? JSON.stringify(v) : null;
    this.secrets.set(oauthSecret(this.id), s);
    this.persist(oauthSecret(this.id), s);
  }
  get redirectUrl() {
    return this.redirect;
  }
  get clientMetadata() {
    return { client_name: 'openbot', redirect_uris: [this.redirect], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' };
  }
  state() {
    return (this.lastState = randomBytes(16).toString('hex'));
  }
  // The engine's port changes each launch; a registration made for another address is made again.
  clientInformation() {
    const s = this.load();
    return s.redirect === this.redirect ? s.client : undefined;
  }
  saveClientInformation(client: unknown) {
    this.save({ ...this.load(), client, redirect: this.redirect });
  }
  tokens() {
    return this.load().tokens;
  }
  saveTokens(tokens: unknown) {
    this.save({ ...this.load(), tokens });
  }
  redirectToAuthorization(url: URL) {
    this.onUrl(url);
  }
  saveCodeVerifier(v: string) {
    this.verifier = v;
  }
  codeVerifier() {
    return this.verifier;
  }
  invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery') {
    const s = this.load();
    if (scope === 'all') return this.save(null);
    if (scope === 'tokens') delete s.tokens;
    if (scope === 'client') delete s.client;
    if (scope === 'verifier') this.verifier = '';
    this.save(s);
  }
}

export interface ConnectorDeps {
  config: Config;
  store: Store;
  secrets: Secrets;
  /** Asks the desktop app to keep a secret in the OS keychain (OAuth tokens). */
  persist: (name: string, value: string | null) => void;
  /** Reports status changes and sign-in addresses to the app. */
  emit: Emit;
  /** Where the browser comes back after signing in: http://127.0.0.1:<port>/oauth/callback. */
  callbackUrl: () => string;
}

export class Connectors {
  private readonly live = new Map<string, Live>();
  private readonly status = new Map<string, { status: ConnectorStatus; error?: string }>();
  private readonly pendingSignIn = new Map<string, { id: string; transport: StreamableHTTPClientTransport; url: string }>();
  private readonly connecting = new Map<string, Promise<void>>();

  constructor(private readonly d: ConnectorDeps) {}

  /* ---------- configuration ---------- */

  private added(): ConnectorConfig[] {
    return this.d.store.setting<unknown[]>('connectors.added', []).flatMap((c) => {
      const r = ConnectorConfig.safeParse(c);
      return r.success ? [r.data] : [];
    });
  }
  private state(): Record<string, { enabled?: boolean; folders?: string[]; file?: string }> {
    return this.d.store.setting('connectors.state', {});
  }

  all(): ConnectorConfig[] {
    const state = this.state();
    const pinned = this.d.config.connectors.pinned.map((p) => ConnectorConfig.parse({ ...p, source: 'pinned', ...state[p.id] }));
    return [...pinned, ...this.added().map((c) => ({ ...c, ...state[c.id] }))];
  }

  get(id: string): ConnectorConfig | null {
    return this.all().find((c) => c.id === id) ?? null;
  }

  /** The secrets a connector needs that aren't set. */
  missing(c: ConnectorConfig): string[] {
    const names = new Set<string>();
    for (const v of [...c.args, ...Object.values(c.env), ...Object.values(c.headers), c.url ?? '']) for (const m of v.matchAll(/\{secret:([^}]+)\}/g)) names.add(m[1]!);
    if (c.auth === 'token') names.add(tokenSecret(c.id));
    return [...names].filter((n) => !this.d.secrets.has(n));
  }

  list(): ConnectorView[] {
    return this.all().map((c) => {
      const s = this.status.get(c.id);
      const missing = this.missing(c);
      const status: ConnectorStatus = s?.status ?? (c.enabled ? (missing.length ? 'needs-key' : 'connecting') : 'off');
      return { ...c, status, error: s?.error, missing, tools: (this.live.get(c.id)?.tools ?? []).map((t) => ({ name: t.name, description: t.description ?? '' })) };
    });
  }

  /** Adds a connector from the registry or one you describe yourself. */
  add(input: unknown): ConnectorConfig {
    const c = ConnectorConfig.parse(input);
    if (c.source === 'pinned') throw new InputError('Pinned connectors are already in the list.');
    if (c.transport === 'stdio' && !c.command) throw new InputError('A connector that runs on this PC needs a command.');
    if (c.transport !== 'stdio' && !c.url) throw new InputError('A connector on a server needs its address.');
    let id = c.id;
    for (let n = 2; this.get(id); n++) id = `${c.id}-${n}`;
    const saved = { ...c, id, enabled: false };
    this.d.store.setSetting('connectors.added', [...this.added(), saved]);
    return saved;
  }

  async update(id: string, patch: { enabled?: boolean; folders?: string[]; file?: string; args?: string[]; env?: Record<string, string>; url?: string; name?: string }): Promise<ConnectorView> {
    const c = this.get(id);
    if (!c) throw new InputError(`There is no connector called ${id}.`);
    const state = this.state();
    state[id] = { ...state[id], ...(patch.enabled !== undefined && { enabled: patch.enabled }), ...(patch.folders && { folders: patch.folders }), ...(patch.file !== undefined && { file: patch.file }) };
    this.d.store.setSetting('connectors.state', state);
    if (c.source !== 'pinned' && (patch.args || patch.env || patch.url || patch.name)) {
      const next = ConnectorConfig.parse({ ...c, ...patch });
      this.d.store.setSetting('connectors.added', this.added().map((a) => (a.id === id ? { ...next, enabled: a.enabled } : a)));
    }
    await this.disconnect(id);
    if (this.get(id)!.enabled) await this.connect(id);
    return this.list().find((v) => v.id === id)!;
  }

  async remove(id: string): Promise<void> {
    await this.disconnect(id);
    const state = this.state();
    delete state[id];
    this.d.store.setSetting('connectors.state', state);
    this.d.store.setSetting('connectors.added', this.added().filter((a) => a.id !== id));
    for (const name of [tokenSecret(id), oauthSecret(id)]) {
      if (this.d.secrets.has(name)) {
        this.d.secrets.set(name, null);
        this.d.persist(name, null);
      }
    }
  }

  /* ---------- connecting ---------- */

  private setStatus(id: string, status: ConnectorStatus, error?: string) {
    this.status.set(id, { status, error });
    this.d.emit({ type: 'connector', id, status, error });
  }

  /** Connects every enabled connector, without waiting for the slow ones. */
  start(): void {
    for (const c of this.all()) if (c.enabled) void this.connect(c.id);
  }

  private resolve(c: ConnectorConfig): { args: string[]; env: Record<string, string>; url?: string; headers: Record<string, string> } {
    const fill = (v: string) => v.replace(/\{secret:([^}]+)\}/g, (_, n: string) => this.d.secrets.get(n) ?? '').replace(/\{file\}/g, c.file ?? '');
    const args = c.args.flatMap((a) => (a === '{folders}' ? c.folders : [fill(a)]));
    const env = Object.fromEntries(Object.entries(c.env).map(([k, v]) => [k, fill(v)]));
    const headers = Object.fromEntries(Object.entries(c.headers).map(([k, v]) => [k, fill(v)]));
    if (c.auth === 'token') headers.authorization = `Bearer ${this.d.secrets.get(tokenSecret(c.id))}`;
    return { args, env, url: c.url ? fill(c.url) : undefined, headers };
  }

  async connect(id: string): Promise<void> {
    const running = this.connecting.get(id);
    if (running) return running;
    const job = this.doConnect(id).finally(() => this.connecting.delete(id));
    this.connecting.set(id, job);
    return job;
  }

  private async doConnect(id: string): Promise<void> {
    const c = this.get(id);
    if (!c) return;
    await this.disconnect(id, false);
    const missing = this.missing(c);
    if (missing.length) return this.setStatus(id, 'needs-key', `Needs ${missing.join(', ')}. ${c.token_help ?? ''}`.trim());
    if (c.args.includes('{folders}') && !c.folders.length) return this.setStatus(id, 'error', 'Choose at least one folder for this connector.');
    if (c.args.some((a) => a.includes('{file}')) && !c.file) return this.setStatus(id, 'error', 'Choose the file this connector opens.');
    this.setStatus(id, 'connecting');
    const r = this.resolve(c);
    const client = new Client({ name: 'openbot', version: '0.1.0' });
    let stderr = '';
    try {
      let transport: Transport;
      if (c.transport === 'stdio') {
        const t = new StdioClientTransport({ command: c.command!, args: r.args, env: { ...getDefaultEnvironment(), ...r.env }, stderr: 'pipe' });
        t.stderr?.on('data', (b: Buffer) => (stderr = (stderr + b.toString()).slice(-2000)));
        transport = t;
        await client.connect(transport, { timeout: 120_000 });
      } else {
        const url = new URL(r.url!);
        if (c.transport === 'sse') {
          transport = new SSEClientTransport(url, { requestInit: { headers: r.headers } });
          await client.connect(transport, { timeout: 30_000 });
        } else {
          const signIn = c.auth === 'oauth' ? this.signInFor(c) : undefined;
          const t = new StreamableHTTPClientTransport(url, { requestInit: { headers: r.headers }, authProvider: signIn });
          try {
            await client.connect(t, { timeout: 30_000 });
          } catch (e) {
            if (e instanceof UnauthorizedError && signIn) {
              this.pendingSignIn.set(signIn.lastState, { id, transport: t, url: this.signInUrls.get(id) ?? '' });
              return this.setStatus(id, 'needs-sign-in', 'Sign in to finish connecting.');
            }
            throw e;
          }
          transport = t;
        }
      }
      const tools: McpTool[] = [];
      let cursor: string | undefined;
      do {
        const page = await client.listTools(cursor ? { cursor } : undefined, { timeout: 30_000 });
        tools.push(...(page.tools as McpTool[]));
        cursor = page.nextCursor;
      } while (cursor && tools.length < 500);
      this.live.set(id, { client, tools });
      this.setStatus(id, 'ready');
    } catch (e) {
      await client.close().catch(() => {});
      const why = (e as Error).message || String(e);
      const hint = /ENOENT|not found|spawn/i.test(why) && c.needs ? ` It needs ${c.needs}.` : '';
      this.setStatus(id, 'error', `${why}${hint}${stderr ? `\n${stderr.trim().split('\n').slice(-4).join('\n')}` : ''}`.slice(0, 1200));
    }
  }

  private readonly signInUrls = new Map<string, string>();
  private signInFor(c: ConnectorConfig): SignIn {
    return new SignIn(c.id, this.d.callbackUrl(), this.d.secrets, this.d.persist, (url) => {
      this.signInUrls.set(c.id, url.toString());
      this.d.emit({ type: 'connector_sign_in', id: c.id, url: url.toString() });
    });
  }

  /** The address to open in the browser to sign in to a connector, once connecting has asked for it. */
  signInUrl(id: string): string | null {
    for (const p of this.pendingSignIn.values()) if (p.id === id) return this.signInUrls.get(id) ?? p.url;
    return null;
  }

  /** The browser came back from signing in. */
  async finishSignIn(state: string, code: string): Promise<string> {
    const p = this.pendingSignIn.get(state);
    if (!p) throw new Error('This sign-in is not one openbot started, or it has expired. Start it again from Connectors.');
    this.pendingSignIn.delete(state);
    await p.transport.finishAuth(code);
    await this.connect(p.id);
    return this.get(p.id)?.name ?? p.id;
  }

  async disconnect(id: string, report = true): Promise<void> {
    const l = this.live.get(id);
    this.live.delete(id);
    if (l) await l.client.close().catch(() => {});
    for (const [k, p] of this.pendingSignIn) if (p.id === id) this.pendingSignIn.delete(k);
    if (report) this.setStatus(id, 'off');
  }

  async close(): Promise<void> {
    await Promise.all([...this.live.keys()].map((id) => this.disconnect(id, false)));
  }

  /* ---------- tools for agents ---------- */

  tools(): Tool<Record<string, unknown>>[] {
    const out: Tool<Record<string, unknown>>[] = [];
    for (const [id, l] of this.live) {
      const c = this.get(id);
      if (!c) continue;
      for (const t of l.tools) {
        const schema = { type: 'object', properties: {}, ...t.inputSchema } as Record<string, unknown>;
        delete schema.$schema;
        const required = Array.isArray(schema.required) ? (schema.required as string[]) : [];
        out.push({
          name: exposedName(id, t.name),
          description: cut(`[${c.name}] ${t.description ?? t.name}`, 1000),
          parameters: schema,
          schema: z.record(z.string(), z.unknown()).superRefine((v, ctx) => {
            for (const k of required) if (v[k] === undefined) ctx.addIssue({ code: 'custom', message: `${k} is required` });
          }),
          capability: `connector:${id}`,
          summary: (a) => `${c.name}: ${t.name}${Object.keys(a).length ? ` ${cut(JSON.stringify(a), 160)}` : ''}`,
          run: async (args, ctx) => {
            const live = this.live.get(id);
            if (!live) return `${c.name} is not connected any more.`;
            const res: any = await live.client.callTool({ name: t.name, arguments: args }, undefined, { signal: ctx.signal, timeout: 120_000 });
            const parts = (res.content ?? []).map((p: any) =>
              p.type === 'text' ? p.text : p.type === 'resource' ? (p.resource?.text ?? `[resource ${p.resource?.uri}]`) : p.type === 'resource_link' ? `[${p.name ?? 'link'}: ${p.uri}]` : `[${p.type} not shown]`,
            );
            const text = parts.join('\n') || (res.structuredContent ? JSON.stringify(res.structuredContent) : '(no output)');
            return cut(`${res.isError ? 'The tool reported an error: ' : ''}${text}`, 12000);
          },
        });
      }
    }
    return out;
  }
}
