// The local API the desktop app talks to: HTTP on 127.0.0.1, with answers and downloads streamed as server-sent
// events. Every request needs the token the app was given at launch, so other programs on this PC can't use it.
// The same API also answers your other devices over Tailscale when that is switched on (remote.ts): there it needs the
// access key instead, and a few routes (marked local) only answer on this PC.
import { timingSafeEqual } from 'node:crypto';
import { stringify } from 'yaml';
import { z } from 'zod';
import type { Decision } from './approvals.ts';
import { BusyError, SendBody } from './chat.ts';
import type { Engine } from './engine.ts';
import { VERSION } from './engine.ts';
import { chooseContext, ollamaAdvice } from './hardware.ts';
import { SHARED } from './memory.ts';
import { searchRegistry } from './tools/registry.ts';
import type { EngineEvent, Think } from './types.ts';
import { THINK } from './types.ts';
import { KEY_SECRET, RemoteControl } from './remote.ts';
import { findOllama, testOllama } from './tailscale.ts';
import { report, setCrashReports } from './sentry.ts';
import { InputError } from './util.ts';
import type { WebFiles } from './web.ts';

export const ORIGINS = ['tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost', 'http://localhost:1420', 'http://127.0.0.1:1420'];

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
const notFound = (what = 'That') => new HttpError(404, `${what} doesn't exist.`);

/** Settings the app may change, and what each may hold. */
const SETTINGS = {
  think: z.enum(THINK as [Think, ...Think[]]),
  profanity: z.boolean(),
  'persona.custom': z.string().max(4000),
  'user.name': z.string().max(80),
  'role.default': z.string().max(40),
  'model.default': z.string().max(200),
  theme: z.enum(['dark', 'light', 'system']),
  'motion.reduced': z.boolean(),
  'secret.unlocked': z.boolean(),
  // Another PC's Ollama, like http://100.101.102.103:11434. Empty: this PC's.
  'ollama.url': z.string().max(300).refine((v) => v === '' || /^https?:\/\/[^\s/?#]+(\/[^\s?#]*)?$/.test(v), 'Use an address like http://100.101.102.103:11434'),
  'remote.enabled': z.boolean(),
  'remote.port': z.number().int().min(1024).max(65535),
  // The first-run checklist on the empty chat screen was put away.
  'checklist.dismissed': z.boolean(),
  // Look for a newer openbot on GitHub when the app opens.
  'update.check': z.boolean(),
  // Send crash reports (errors and timings, never chat text or keys) to the developers. On unless switched off.
  'crash.reports': z.boolean(),
} as const;

/** Whether a request came from this PC or from another device on the tailnet. */
interface Ctx {
  remote: boolean;
}
type Handler = (req: Request, p: Record<string, string>, url: URL, ctx: Ctx) => Promise<Response> | Response;
export interface Route {
  method: string;
  pattern: RegExp;
  keys: string[];
  handler: Handler;
  /** Needs no token (the sign-in callback). Never answered over the tailnet. */
  open?: boolean;
  /** Only answered on this PC. */
  local?: boolean;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The page a browser lands on after signing in. `text` must already be escaped. */
function callbackPage(title: string, text: string, status = 200): Response {
  return new Response(
    `<!doctype html><meta charset="utf-8"><title>${escapeHtml(title)}</title><body style="font:16px system-ui;background:#0f1012;color:#f2f3f5;display:grid;place-items:center;height:100vh;margin:0"><div style="max-width:28rem;text-align:center"><h1 style="font-size:1.4rem">${escapeHtml(title)}</h1><p style="color:#9aa0a8">${text}</p></div>`,
    { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } },
  );
}

const json = (data: unknown, status = 200) => Response.json(data, { status });
const sse = (body: ReadableStream<Uint8Array>) => new Response(body, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' } });

async function body<T>(req: Request, schema: z.ZodType<T>): Promise<T> {
  let raw: unknown = {};
  const text = await req.text();
  if (text.trim()) {
    try {
      raw = JSON.parse(text);
    } catch {
      throw new HttpError(400, 'The request body is not JSON.');
    }
  }
  const r = schema.safeParse(raw);
  if (!r.success) throw new HttpError(400, z.prettifyError(r.error));
  return r.data;
}

/** A stream of engine events as server-sent events, until the client goes away. */
function eventStream(subscribe: (send: (e: EngineEvent) => void) => () => void): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  let stop = () => {};
  return new ReadableStream({
    start(c) {
      const ping = setInterval(() => c.enqueue(enc.encode(': ping\n\n')), 15000);
      const off = subscribe((e) => c.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`)));
      c.enqueue(enc.encode(': open\n\n'));
      stop = () => (clearInterval(ping), off());
    },
    cancel: () => stop(),
  });
}

interface Pull {
  name: string;
  status: string;
  completed: number;
  total: number;
  error?: string;
  done: boolean;
  controller: AbortController;
}

export function routes(engine: Engine): Route[] {
  const table: Route[] = [];
  const add = (method: string, path: string, handler: Handler, flags: { open?: boolean; local?: boolean } = {}) => {
    const keys: string[] = [];
    const pattern = new RegExp(`^${path.replace(/:(\w+)/g, (_, k: string) => (keys.push(k), '([^/]+)'))}$`);
    table.push({ method, pattern, keys, handler, ...flags });
  };
  const remote = () => {
    if (!engine.remote) throw new HttpError(503, 'Remote access is not set up in this engine.');
    return engine.remote;
  };
  const pulls = new Map<string, Pull>();
  const pullView = (p: Pull) => ({ name: p.name, status: p.status, completed: p.completed, total: p.total, error: p.error, done: p.done });

  /* ---------- status ---------- */

  add('GET', '/health', async (_req, _p, _url, ctx) => {
    const hw = engine.localHardware;
    const ollama = await engine.ollama.status(hw ? chooseContext(hw) : null);
    const loadedContext = Math.max(0, ...ollama.loaded.map((m) => m.contextLength ?? 0));
    if (loadedContext) engine.knownContext = loadedContext;
    return json({ ok: true, version: VERSION, ollama: { ...ollama, url: engine.ollama.base, remote: engine.ollamaRemote }, warnings: engine.config.warnings, port: engine.port, viaTailnet: ctx.remote });
  });

  add('GET', '/hardware', () => json({ hardware: engine.hardware, advice: engine.hardware ? ollamaAdvice(engine.hardware) : null }));

  /* ---------- models ---------- */

  add('GET', '/models', async () => {
    const installed = await engine.installed(true);
    const { models, errors } = await engine.gateway.list(engine.localHardware, installed);
    return json({ models, errors, ollama: installed !== null, default: engine.store.setting('model.default', engine.config.models.default), vision: engine.config.models.vision, embeddings: engine.config.models.embeddings });
  });

  add('GET', '/models/pulls', () => json([...pulls.values()].map(pullView)));

  add('POST', '/models/pull', async (req) => {
    const { name } = await body(req, z.object({ name: z.string().min(1).max(200).regex(/^[\w.:/-]+$/) }));
    const id = name.replace(/^ollama\//, '');
    let p = pulls.get(id);
    if (!p || p.done) {
      p = { name: id, status: 'starting', completed: 0, total: 0, done: false, controller: new AbortController() };
      pulls.set(id, p);
      const cur = p;
      engine.emit({ type: 'pull', ...pullView(cur) });
      let last = 0;
      engine.ollama
        .pull(
          id,
          (pr) => {
            cur.status = pr.status;
            if (pr.total) cur.total = pr.total;
            if (pr.completed !== undefined) cur.completed = pr.completed;
            if (Date.now() - last > 250) {
              last = Date.now();
              engine.emit({ type: 'pull', ...pullView(cur) });
            }
          },
          cur.controller.signal,
        )
        .then(() => (cur.status = 'success'))
        .catch((e) => (cur.error = cur.controller.signal.aborted ? 'Cancelled.' : (e as Error).message))
        .finally(() => {
          cur.done = true;
          void engine.installed(true);
          engine.emit({ type: 'pull', ...pullView(cur) });
        });
    }
    return json(pullView(p), 202);
  });

  add('POST', '/models/pull/:name/cancel', (_req, p) => {
    const pull = pulls.get(decodeURIComponent(p.name!));
    if (!pull || pull.done) throw notFound('That download');
    pull.controller.abort();
    return json({ ok: true });
  });

  add('DELETE', '/models/:name', async (_req, p) => {
    await engine.ollama.remove(decodeURIComponent(p.name!).replace(/^ollama\//, ''));
    await engine.installed(true);
    return json({ ok: true });
  });

  /* ---------- chats ---------- */

  add('GET', '/chats', () => json(engine.chats.list()));

  add('POST', '/chats', async (req) => {
    const b = await body(req, z.object({ roleId: z.string().optional(), personaId: z.string().optional(), model: z.string().optional() }));
    return json(engine.chats.create(b), 201);
  });

  add('GET', '/chats/:id', (_req, p) => {
    const c = engine.chats.get(p.id!);
    if (!c) throw notFound('That chat');
    return json(c);
  });

  add('PATCH', '/chats/:id', async (req, p) => {
    const b = await body(req, z.object({ title: z.string().max(200).optional(), roleId: z.string().optional(), personaId: z.string().optional(), model: z.string().optional(), pinned: z.boolean().optional() }));
    if (!engine.store.chat(p.id!)) throw notFound('That chat');
    const { pinned, ...rest } = b;
    if (pinned !== undefined) engine.chats.pin(p.id!, pinned);
    return json(engine.chats.update(p.id!, rest));
  });

  add('GET', '/chats/:id/export', (_req, p) => {
    if (!engine.store.chat(p.id!)) throw notFound('That chat');
    return json(engine.chats.exportMarkdown(p.id!));
  });

  // Every chat, searched by what was said in it and by title.
  add('GET', '/search', (_req, _p, url) => json({ results: engine.store.search(url.searchParams.get('q') ?? '') }));

  /* ---------- comparing models ---------- */

  add('POST', '/compare', async (req) => {
    const b = await body(req, SendBody.extend({ models: z.array(z.string().min(1)).min(2).max(3), chatId: z.string().optional(), roleId: z.string().optional(), personaId: z.string().optional() }));
    const { group, chats } = engine.chats.compare(b);
    return json({ group, chats }, 201);
  });
  add('GET', '/compare/:group', (_req, p) => {
    const chats = engine.chats.comparison(p.group!);
    if (!chats.length) throw notFound('That comparison');
    return json({ group: p.group, chats: chats.map((c) => ({ ...c, running: !!engine.chats.running(c.id) })) });
  });
  add('POST', '/compare/:group/keep', async (req, p) => {
    const b = await body(req, z.object({ chatId: z.string(), replace: z.string().optional() }));
    return json(engine.chats.keep(p.group!, b.chatId, b.replace));
  });
  add('DELETE', '/compare/:group', (_req, p) => {
    engine.chats.discard(p.group!);
    return json({ ok: true });
  });

  add('DELETE', '/chats/:id', (_req, p) => {
    engine.chats.remove(p.id!);
    return json({ ok: true });
  });

  add('POST', '/chats/:id/messages', async (req, p) => {
    if (!engine.store.chat(p.id!)) throw notFound('That chat');
    const b = await body(req, SendBody);
    return sse(engine.chats.send(p.id!, b).stream());
  });

  add('POST', '/chats/:id/retry', async (req, p) => {
    if (!engine.store.chat(p.id!)) throw notFound('That chat');
    const b = await body(req, z.object({ model: z.string().optional(), think: z.enum(THINK as [Think, ...Think[]]).optional() }));
    return sse(engine.chats.retry(p.id!, b).stream());
  });

  add('GET', '/chats/:id/stream', (_req, p) => {
    const t = engine.chats.running(p.id!);
    return t ? sse(t.stream()) : new Response(null, { status: 204 });
  });

  add('POST', '/chats/:id/stop', (_req, p) => json({ stopped: engine.chats.stop(p.id!) }));

  add('DELETE', '/chats/:id/messages/:mid', (_req, p) => json({ deleted: engine.chats.truncate(p.id!, Number(p.mid)) }));

  add('GET', '/files/:id', (_req, p) => {
    const f = engine.store.file(Number(p.id));
    if (!f) throw notFound('That file');
    return new Response(new Uint8Array(f.data), { headers: { 'content-type': f.mime, 'content-disposition': `inline; filename="${encodeURIComponent(f.name)}"`, 'cache-control': 'private, max-age=31536000, immutable' } });
  });

  /* ---------- approvals ---------- */

  add('GET', '/approvals', () => json(engine.approvals.waiting()));

  add('POST', '/approvals/:id', async (req, p) => {
    const { decision } = await body(req, z.object({ decision: z.enum(['allow', 'always', 'deny']) }));
    if (!engine.approvals.decide(p.id!, decision as Decision)) throw new HttpError(410, 'That question was already answered, or the chat stopped.');
    return json({ ok: true });
  });

  /* ---------- agents and personalities ---------- */

  add('GET', '/roles', () => json(engine.roles.list()));

  add('POST', '/roles', async (req) => {
    const raw = await body(req, z.record(z.string(), z.unknown()));
    if (engine.roles.get(String(raw.id ?? ''))) throw new HttpError(409, `There is already an agent with the id ${raw.id}.`);
    return json(engine.roles.save(raw), 201);
  });

  add('PUT', '/roles/:id', async (req, p) => {
    const raw = await body(req, z.record(z.string(), z.unknown()));
    return json(engine.roles.save({ ...raw, id: p.id }));
  });

  add('DELETE', '/roles/:id', (_req, p) => {
    const r = engine.roles.remove(p.id!);
    if (r === 'missing') throw notFound('That agent');
    return json({ result: r });
  });

  add('POST', '/roles/import', async (req) => {
    const type = req.headers.get('content-type') ?? '';
    const text = type.includes('json') ? (await body(req, z.object({ yaml: z.string().max(100000) }))).yaml : await req.text();
    return json(engine.roles.importYaml(text), 201);
  });

  add('GET', '/roles/:id/export', (_req, p) => {
    const r = engine.roles.get(p.id!);
    if (!r) throw notFound('That agent');
    const { builtin: _b, changed: _c, folders: _f, ...def } = r;
    return new Response(`# openbot role\n${stringify(def)}`, { headers: { 'content-type': 'text/yaml', 'content-disposition': `attachment; filename="${r.id}.role.yaml"` } });
  });

  add('GET', '/personas', () => json(engine.config.personas));

  /* ---------- memory ---------- */

  add('GET', '/memory', (_req, _p, url) => {
    const scope = url.searchParams.get('scope') ?? undefined;
    return json(engine.memory.list(scope).map(({ embedding, ...m }) => ({ ...m, embedded: !!embedding })));
  });

  add('POST', '/memory', async (req) => {
    const b = await body(req, z.object({ scope: z.string().default(SHARED), text: z.string().min(1).max(1000) }));
    if (b.scope !== SHARED && !engine.roles.get(b.scope)) throw new HttpError(400, `There is no agent called ${b.scope}.`);
    const { row, updated } = await engine.memory.save(b.scope, b.text, null);
    const { embedding, ...m } = row;
    return json({ ...m, embedded: !!embedding, updated }, updated ? 200 : 201);
  });

  add('PATCH', '/memory/:id', async (req, p) => {
    const b = await body(req, z.object({ text: z.string().min(1).max(1000) }));
    if (!engine.store.memory(Number(p.id))) throw notFound('That memory');
    const { embedding, ...m } = await engine.memory.update(Number(p.id), b.text);
    return json({ ...m, embedded: !!embedding });
  });

  add('POST', '/memory/:id/promote', (_req, p) => {
    if (!engine.store.memory(Number(p.id))) throw notFound('That memory');
    const { embedding, ...m } = engine.memory.promote(Number(p.id));
    return json({ ...m, embedded: !!embedding });
  });

  add('DELETE', '/memory/:id', (_req, p) => {
    engine.memory.remove(Number(p.id));
    return json({ ok: true });
  });

  /* ---------- connectors ---------- */

  add('GET', '/connectors', () => json({ connectors: engine.connectors.list(), suggested: engine.config.connectors.suggested_searches }));

  add('GET', '/connectors/catalog', async (_req, _p, url) => {
    const q = url.searchParams.get('q') ?? '';
    if (q.trim().length < 2) throw new HttpError(400, 'Search for at least two letters.');
    try {
      return json(await searchRegistry(q, engine.web.fetch ?? fetch));
    } catch (e) {
      throw new HttpError(502, `The connector catalog couldn't be searched: ${(e as Error).message}`);
    }
  });

  add('POST', '/connectors', async (req) => json(engine.connectors.add(await body(req, z.record(z.string(), z.unknown()))), 201));

  add('PATCH', '/connectors/:id', async (req, p) => {
    const b = await body(
      req,
      z.object({ enabled: z.boolean().optional(), folders: z.array(z.string()).optional(), file: z.string().optional(), args: z.array(z.string()).optional(), env: z.record(z.string(), z.string()).optional(), url: z.string().optional(), name: z.string().optional() }),
    );
    if (!engine.connectors.get(p.id!)) throw notFound('That connector');
    return json(await engine.connectors.update(p.id!, b));
  });

  add('POST', '/connectors/:id/connect', async (_req, p) => {
    if (!engine.connectors.get(p.id!)) throw notFound('That connector');
    await engine.connectors.connect(p.id!);
    return json(engine.connectors.list().find((c) => c.id === p.id));
  });

  // The service sends the browser back to 127.0.0.1, so signing in only works on this PC.
  add('GET', '/connectors/:id/sign-in', (_req, p) => json({ url: engine.connectors.signInUrl(p.id!) }), { local: true });

  add('DELETE', '/connectors/:id', async (_req, p) => {
    if (!engine.connectors.get(p.id!)) throw notFound('That connector');
    await engine.connectors.remove(p.id!);
    return json({ ok: true });
  });

  // The browser lands here after signing in to a connector. It carries no token, so it only accepts a sign-in openbot
  // started (the state must match).
  add(
    'GET',
    '/oauth/callback',
    async (_req, _p, url) => {
      const page = callbackPage;
      const esc = escapeHtml;
      const error = url.searchParams.get('error');
      if (error) return page('Not signed in', esc(url.searchParams.get('error_description') ?? error), 400);
      const code = url.searchParams.get('code');
      const state = url.searchParams.get('state');
      if (!code || !state) return page('Not signed in', 'The sign-in came back without a code.', 400);
      try {
        const name = await engine.connectors.finishSignIn(state, code);
        return page(`Signed in to ${esc(name)}`, 'You can close this tab and go back to openbot.');
      } catch (e) {
        return page('Not signed in', esc((e as Error).message), 400);
      }
    },
    { open: true },
  );

  /* ---------- connecting GPT, Claude and OpenRouter ---------- */

  // Tries a key against its service before keeping it, and lists what it unlocks.
  add('POST', '/providers/:id/check', async (req, p) => {
    const b = await body(req, z.object({ key: z.string().trim().min(8).max(1000), save: z.boolean().default(true) }));
    let models: string[];
    try {
      models = await engine.gateway.checkKey(p.id!, b.key);
    } catch (e) {
      throw new HttpError(400, `That key didn’t work: ${(e as Error).message}`);
    }
    if (b.save) engine.persistSecret(engine.config.provider(p.id!)!.key!, b.key);
    return json({ ok: true, models: models.slice(0, 200) });
  });

  /* ---------- updates from GitHub ---------- */

  // Only from this PC: updating replaces openbot's files and restarts it.
  add('GET', '/update', async () => json(await engine.updater.check()), { local: true });
  add(
    'POST',
    '/update/apply',
    async () => {
      try {
        return json(await engine.updater.apply());
      } catch (e) {
        throw new HttpError(409, (e as Error).message);
      }
    },
    { local: true },
  );
  add(
    'POST',
    '/update/restart',
    () => {
      engine.updater.restart();
      return json({ ok: true });
    },
    { local: true },
  );

  // OpenRouter sends the browser back to this PC, so signing in only works here.
  add(
    'POST',
    '/providers/openrouter/sign-in',
    () => json({ url: engine.openrouter.start(`http://localhost:${engine.port}`).url }),
    { local: true },
  );

  add(
    'GET',
    '/oauth/openrouter/:state',
    async (_req, p, url) => {
      const code = url.searchParams.get('code');
      if (!code) return callbackPage('Not signed in', 'OpenRouter came back without a code. Try again from openbot.', 400);
      try {
        const key = await engine.openrouter.finish(p.state!, code);
        engine.persistSecret('openrouter', key);
        engine.emit({ type: 'provider', provider: 'openrouter', connected: true });
        return callbackPage('Signed in to OpenRouter', 'GPT, Claude and the rest of OpenRouter’s models are now in openbot’s model picker. You can close this tab.');
      } catch (e) {
        engine.emit({ type: 'provider', provider: 'openrouter', connected: false, error: (e as Error).message });
        return callbackPage('Not signed in', escapeHtml((e as Error).message), 400);
      }
    },
    { open: true },
  );

  /* ---------- keys and settings ---------- */

  // Keys normally reach the engine from the OS keychain through the desktop app. These routes let the app (and
  // development without the desktop shell) set them directly; a key is never sent back, only whether it is set.
  // The desktop app keeps what is set here in the OS keychain (engine.persistSecret).
  const secretName = (raw: string) => {
    const name = decodeURIComponent(raw);
    if (name === KEY_SECRET) throw new HttpError(400, 'Make a new access key in Settings instead.');
    return name;
  };
  add('GET', '/secrets', () => json({ set: engine.secrets.names().filter((n) => !n.endsWith(':oauth') && n !== KEY_SECRET) }));

  add('PUT', '/secrets/:name', async (req, p) => {
    const name = secretName(p.name!);
    const { value } = await body(req, z.object({ value: z.string().min(1).max(10000) }));
    engine.persistSecret(name, value.trim());
    return json({ ok: true });
  });

  add('DELETE', '/secrets/:name', (_req, p) => {
    engine.persistSecret(secretName(p.name!), null);
    return json({ ok: true });
  });

  add('GET', '/settings', () => {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(SETTINGS)) out[k] = engine.store.setting(k, null);
    return json(out);
  });

  add('PATCH', '/settings', async (req, _p, _url, ctx) => {
    const b = await body(req, z.record(z.string(), z.unknown()));
    const valid: [string, unknown][] = [];
    for (const [k, v] of Object.entries(b)) {
      const schema = SETTINGS[k as keyof typeof SETTINGS];
      if (!schema) throw new HttpError(400, `There is no setting called ${k}.`);
      if (ctx.remote && k.startsWith('remote.')) throw new HttpError(403, 'Change remote access on the PC running openbot.');
      const r = (schema as z.ZodType).safeParse(v);
      if (!r.success) throw new HttpError(400, `${k}: ${z.prettifyError(r.error)}`);
      valid.push([k, r.data]);
    }
    for (const [k, v] of valid) engine.store.setSetting(k, v);
    if ('crash.reports' in b) setCrashReports(b['crash.reports'] !== false);
    if ('ollama.url' in b) engine.setOllamaUrl((b['ollama.url'] as string) || null);
    if (valid.some(([k]) => k.startsWith('remote.')) && engine.remote) {
      if (engine.store.setting('remote.enabled', false) && !engine.remote.key) engine.remote.newKey();
      await engine.remote.apply();
    }
    return json({ ok: true });
  });

  add('GET', '/usage', (_req, _p, url) => {
    const days = Math.min(365, Math.max(1, Number(url.searchParams.get('days') ?? 30)));
    return json(engine.store.usageByModel(new Date(Date.now() - days * 86400000).toISOString()));
  });

  add('GET', '/events', () => sse(eventStream((send) => engine.onEvent(send))));

  /* ---------- Tailscale ---------- */

  // Remote access: its status and the access key, shown only on this PC.
  add('GET', '/remote', async () => json({ ...(await remote().settled()), key: remote().key }), { local: true });

  add(
    'POST',
    '/remote/key',
    async () => {
      const key = remote().newKey();
      return json({ ...(await remote().apply()), key });
    },
    { local: true },
  );

  add('GET', '/tailscale', async () => json(await engine.tailscale()));

  // Ollama on the other devices of the tailnet, for running models on a PC with a bigger graphics card.
  add('GET', '/tailscale/ollama', async () => {
    const st = await engine.tailscale();
    const found = st.running ? await findOllama(st.peers, engine.fetch) : [];
    return json({ running: st.running, installed: st.installed, state: st.state, found });
  });

  add('POST', '/ollama/test', async (req) => {
    const { url } = await body(req, z.object({ url: z.string().min(1).max(300) }));
    if (!/^https?:\/\//.test(url)) throw new HttpError(400, 'Start the address with http:// (for example http://100.101.102.103:11434).');
    return json(await testOllama(url, engine.fetch));
  });

  return table;
}

export interface ServeOptions {
  port: number;
  token: string;
  hostname?: string;
  origins?: string[];
  /** The app's pages, served to other devices when remote access is on. */
  web?: WebFiles | null;
  /** Where remote access listens instead of this PC's Tailscale address (tests). */
  remoteHostname?: string;
}

export interface HandlerOptions {
  /** The bearer token, or a function that reads it on each request (the remote access key can change). */
  token: string | (() => string | null);
  origins?: string[];
  /** Answering another device on the tailnet: same-origin requests only, and no open or local routes. */
  remote?: boolean;
}

/** Answers one API request. `path` replaces the URL's path (remote access serves the API under /api). */
export type Api = (req: Request, path?: string) => Promise<Response>;

const sameHost = (origin: string, url: URL) => {
  try {
    return new URL(origin).hostname === url.hostname;
  } catch {
    return false;
  }
};

export function handler(engine: Engine, o: HandlerOptions, table: Route[] = routes(engine)): Api {
  const origins = o.origins ?? ORIGINS;
  // Pictures in a chat load by address (<img src>), so /files/ also takes the token in the query.
  const authorized = (req: Request, url: URL, pathname: string) => {
    const token = typeof o.token === 'string' ? o.token : o.token();
    if (!token) return false;
    const expected = Buffer.from(`Bearer ${token}`);
    const given = Buffer.from(req.headers.get('authorization') ?? (pathname.startsWith('/files/') && url.searchParams.get('token') ? `Bearer ${url.searchParams.get('token')}` : ''));
    return given.length === expected.length && timingSafeEqual(given, expected);
  };
  return async (req, path) => {
    const url = new URL(req.url);
    const pathname = path ?? url.pathname;
    const origin = req.headers.get('origin');
    let cors: Record<string, string> = {};
    if (origin) {
      // Where the app's pages and the API share one address, a browser's request carries the page's own origin.
      const same = o.remote && sameHost(origin, url);
      const listed = !o.remote && origins.includes(origin);
      if (!same && !listed) return new Response('Origin not allowed', { status: 403 });
      if (listed) cors = { 'access-control-allow-origin': origin, vary: 'origin' };
    }
    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS', 'access-control-allow-headers': 'authorization, content-type', 'access-control-max-age': '600' } });
    }
    let res: Response;
    try {
      const route = table.find((r) => r.method === req.method && r.pattern.test(pathname) && !(o.remote && r.open));
      if (!route) {
        const known = table.some((r) => r.pattern.test(pathname) && !(o.remote && r.open));
        throw new HttpError(known ? 405 : 404, known ? 'That method is not allowed here.' : 'There is nothing here.');
      }
      if (!route.open && !authorized(req, url, pathname)) throw new HttpError(401, o.remote ? 'The access key is missing or wrong. Pair this device again from Settings on the PC running openbot.' : 'The token is missing or wrong.');
      if (o.remote && route.local) throw new HttpError(403, 'This only works on the PC running openbot.');
      const m = route.pattern.exec(pathname)!;
      const params = Object.fromEntries(route.keys.map((k, i) => [k, m[i + 1]!]));
      res = await route.handler(req, params, url, { remote: !!o.remote });
    } catch (e) {
      const status = e instanceof HttpError ? e.status : e instanceof BusyError ? 409 : e instanceof z.ZodError || e instanceof InputError ? 400 : 500;
      const message = e instanceof z.ZodError ? z.prettifyError(e) : (e as Error).message || String(e);
      if (status === 500) report(e, `${req.method} ${pathname.replace(/\/[^/]*\d[^/]*/g, '/:id')}`);
      res = json({ error: message }, status);
    }
    for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
    return res;
  };
}

/** Serves the API on this PC, and sets up remote access (engine.remote) to serve it over Tailscale when switched on. */
export function serve(engine: Engine, o: ServeOptions) {
  const table = routes(engine);
  const local = handler(engine, o, table);
  const overTailnet = handler(engine, { token: () => engine.secrets.get(KEY_SECRET), remote: true }, table);
  engine.remote = new RemoteControl({ engine, api: (req, path) => overTailnet(req, path), web: o.web ?? null, hostname: o.remoteHostname });
  return Bun.serve({ port: o.port, hostname: o.hostname ?? '127.0.0.1', idleTimeout: 0, fetch: (req) => local(req) });
}
