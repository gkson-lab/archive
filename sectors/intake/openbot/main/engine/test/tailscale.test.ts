import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Engine } from '../src/engine.ts';
import { allowedHost, KEY_SECRET } from '../src/remote.ts';
import { serve } from '../src/server.ts';
import { cliCandidates, findOllama, interfaceAddresses, isTailscaleIp, parseStatus, tailnetAddresses, tailscaleStatus, testOllama, type Exec, type TailscaleStatus } from '../src/tailscale.ts';
import { pack, readWebDir, serveWeb, unpack, type WebFiles } from '../src/web.ts';
import { fakeOllama, testEngine } from './helpers.ts';

const STATUS = JSON.stringify({
  BackendState: 'Running',
  Self: { HostName: 'laptop', DNSName: 'laptop.tail1234.ts.net.', TailscaleIPs: ['100.101.102.103', 'fd7a:115c:a1e0::1'], OS: 'linux', Online: true },
  Peer: {
    'nodekey:a': { HostName: 'desktop', DNSName: 'desktop.tail1234.ts.net.', TailscaleIPs: ['100.64.0.2', 'fd7a:115c:a1e0::2'], OS: 'windows', Online: true },
    'nodekey:b': { HostName: 'phone', DNSName: 'phone.tail1234.ts.net.', TailscaleIPs: ['100.64.0.3'], OS: 'iOS', Online: false },
  },
  CurrentTailnet: { Name: 'someone@example.com', MagicDNSSuffix: 'tail1234.ts.net' },
});

describe('Tailscale status', () => {
  test('knows tailnet addresses', () => {
    for (const ip of ['100.64.0.1', '100.101.102.103', '100.127.255.254', 'fd7a:115c:a1e0::1', '::ffff:100.100.1.1']) expect(isTailscaleIp(ip)).toBe(true);
    for (const ip of ['100.63.255.255', '100.128.0.1', '10.0.0.1', '192.168.1.20', '127.0.0.1', 'fd7a:115c:a1e1::1', '']) expect(isTailscaleIp(ip)).toBe(false);
  });

  test('reads `tailscale status --json`', () => {
    const s = parseStatus(STATUS);
    expect(s.running).toBe(true);
    expect(s.tailnet).toBe('tail1234.ts.net');
    expect(s.self).toEqual({ name: 'laptop', dns: 'laptop.tail1234.ts.net', ips: ['100.101.102.103', 'fd7a:115c:a1e0::1'], os: 'linux', online: true });
    expect(s.peers.map((p) => [p.name, p.online])).toEqual([
      ['desktop', true],
      ['phone', false],
    ]);
  });

  test('finds the tool where each system keeps it, and says when it is missing or stopped', async () => {
    expect(cliCandidates('darwin')).toContain('/Applications/Tailscale.app/Contents/MacOS/Tailscale');
    expect(cliCandidates('win32')).toContain('C:\\Program Files\\Tailscale\\tailscale.exe');

    const tried: string[] = [];
    const missing: Exec = async (cmd) => (tried.push(cmd), { ok: false, out: '', err: `spawn ${cmd} ENOENT` });
    const none = await tailscaleStatus({ exec: missing, platform: 'darwin', exists: () => true });
    expect(none).toMatchObject({ installed: false, running: false, state: 'missing' });
    expect(tried).toContain('/Applications/Tailscale.app/Contents/MacOS/Tailscale');

    // On a Mac the tool may only be inside the app; a path that isn't there is skipped without running it.
    const inApp: Exec = async (cmd) => (cmd.startsWith('/Applications') ? { ok: true, out: STATUS, err: '' } : { ok: false, out: '', err: 'ENOENT' });
    expect(await tailscaleStatus({ exec: inApp, platform: 'darwin', exists: (p) => p.startsWith('/Applications') })).toMatchObject({ installed: true, running: true });

    const stopped: Exec = async () => ({ ok: false, out: '', err: 'Tailscale is stopped.\n' });
    expect(await tailscaleStatus({ exec: stopped, platform: 'linux', exists: () => false })).toMatchObject({ installed: true, running: false, error: 'Tailscale is stopped.' });

    const needsLogin: Exec = async () => ({ ok: true, out: JSON.stringify({ BackendState: 'NeedsLogin' }), err: '' });
    expect(await tailscaleStatus({ exec: needsLogin, platform: 'linux', exists: () => false })).toMatchObject({ installed: true, running: false, state: 'NeedsLogin', self: null });
  });

  test('takes the addresses from Tailscale, or from the network interfaces when it says nothing', async () => {
    const st: TailscaleStatus = { installed: true, ...parseStatus(STATUS) };
    expect(await tailnetAddresses(st)).toEqual({ ips: ['100.101.102.103', 'fd7a:115c:a1e0::1'], dns: 'laptop.tail1234.ts.net' });
    const ifaces = {
      lo: [{ address: '127.0.0.1' }],
      eth0: [{ address: '192.168.1.20' }],
      tailscale0: [{ address: 'fd7a:115c:a1e0::9' }, { address: '100.88.1.2' }],
    } as unknown as Parameters<typeof interfaceAddresses>[0];
    expect(interfaceAddresses(ifaces)).toEqual(['100.88.1.2', 'fd7a:115c:a1e0::9']);
  });

  test('finds Ollama on the other devices of the tailnet', async () => {
    const asked: string[] = [];
    const f = (async (url: string) => {
      asked.push(url);
      if (url === 'http://100.64.0.2:11434/api/version') return Response.json({ version: '0.13.0' });
      if (url === 'http://100.64.0.2:11434/api/tags') return Response.json({ models: [{ name: 'gpt-oss:20b' }, { name: 'qwen3:8b' }] });
      throw new Error('connection refused');
    }) as unknown as typeof fetch;
    const st = parseStatus(STATUS);
    const found = await findOllama([...st.peers, { name: 'printer', dns: '', ips: ['100.64.0.9'], os: 'linux', online: true }], f);
    expect(found).toEqual([{ device: st.peers[0]!, url: 'http://100.64.0.2:11434', version: '0.13.0', models: 2 }]);
    expect(asked.some((u) => u.includes('100.64.0.3'))).toBe(false); // the phone is offline
  });

  test('checks an Ollama address', async () => {
    const fake = fakeOllama();
    try {
      expect(await testOllama(`${fake.url}/v1/`)).toEqual({ ok: true, version: '0.13.0', models: 3 });
      const notOllama = (async () => Response.json({ hello: 1 })) as unknown as typeof fetch;
      expect(await testOllama('http://100.64.0.2:11434', notOllama)).toMatchObject({ ok: false });
      const down = (async () => {
        throw new Error('The operation timed out.');
      }) as unknown as typeof fetch;
      expect(((await testOllama('http://100.64.0.2:11434', down)) as { error: string }).error).toContain('OLLAMA_HOST');
    } finally {
      fake.stop();
    }
  });
});

describe('the app pages', () => {
  const files: WebFiles = new Map([
    ['/index.html', new TextEncoder().encode('<!doctype html><title>openbot</title>')],
    ['/assets/app-1234.js', new TextEncoder().encode('console.log(1)')],
    ['/favicon.svg', new TextEncoder().encode('<svg/>')],
  ]);

  test('serves files with safe headers, and index.html for app paths', async () => {
    const index = serveWeb(files, '/');
    expect(index.headers.get('content-type')).toContain('text/html');
    expect(index.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(index.headers.get('cache-control')).toBe('no-cache');
    const js = serveWeb(files, '/assets/app-1234.js');
    expect(js.headers.get('content-type')).toContain('javascript');
    expect(js.headers.get('cache-control')).toContain('immutable');
    expect(await serveWeb(files, '/chats/12').text()).toContain('<title>openbot');
    expect(serveWeb(files, '/assets/missing.js').status).toBe(404);
    expect(serveWeb(null, '/').status).toBe(503);
  });

  test('never reads the disk for a path', async () => {
    // Only packed files exist; a path that climbs out is just an unknown app path.
    for (const p of ['/../../etc/passwd', '/%2e%2e/%2e%2e/etc/passwd', '/..%2fsecret.txt']) {
      const r = serveWeb(files, p);
      expect(r.status === 404 || (await r.text()).includes('<title>openbot')).toBe(true);
    }
    expect(serveWeb(files, '/%E0%A4%A').status).toBe(400);
  });

  test('packs a folder into one file and back', () => {
    const dir = mkdtempSync(join(tmpdir(), 'openbot-web-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), '<p>hi</p>');
    writeFileSync(join(dir, 'assets', 'a.js'), new Uint8Array([0, 1, 2, 255]));
    const back = unpack(pack(dir));
    expect([...back.keys()].sort()).toEqual(['/assets/a.js', '/index.html']);
    expect([...back.get('/assets/a.js')!]).toEqual([0, 1, 2, 255]);
    expect(readWebDir(dir).get('/index.html')).toEqual(new TextEncoder().encode('<p>hi</p>'));
  });

  test('host names: tailnet ones only', () => {
    for (const h of ['100.64.0.2', 'localhost', '127.0.0.1', 'desktop', 'desktop.tail1234.ts.net', '[fd7a:115c:a1e0::1]']) expect(allowedHost(h)).toBe(true);
    for (const h of ['evil.example', 'desktop.evil.example', '192.168.1.20', '', 'ts.net.evil.example']) expect(allowedHost(h)).toBe(false);
  });
});

describe('remote access and another PC’s Ollama', () => {
  let fake: ReturnType<typeof fakeOllama>;
  let other: ReturnType<typeof fakeOllama>;
  let engine: Engine;
  let server: ReturnType<typeof serve>;
  let base: string;
  const stored: [string, string | null][] = [];
  const token = 'local-token';
  const pages: WebFiles = new Map([['/index.html', new TextEncoder().encode('<!doctype html><title>openbot</title>')]]);

  beforeAll(() => {
    fake = fakeOllama();
    other = fakeOllama({ installed: ['gpt-oss:20b'] });
    // The tailnet: a desktop at 100.64.0.2 whose Ollama is really the second fake.
    const desktop = new URL(other.url);
    const routed = ((input: string | URL | Request, init?: RequestInit) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      if (u.hostname === '100.64.0.2' && u.port === '11434') return fetch(`${desktop.origin}${u.pathname}${u.search}`, init);
      if (u.hostname.startsWith('100.')) return Promise.reject(new Error('connection refused'));
      return fetch(input as Request, init);
    }) as typeof fetch;
    engine = testEngine(fake, { persist: (n, v) => stored.push([n, v]), fetch: routed, tailscale: async () => ({ installed: true, ...parseStatus(STATUS) }) });
    server = serve(engine, { port: 0, token, web: pages, remoteHostname: '127.0.0.1' });
    engine.port = server.port!;
    base = `http://127.0.0.1:${server.port}`;
  });
  afterAll(async () => {
    await server.stop(true);
    await engine.close();
    fake.stop();
    other.stop();
  });

  const call = (path: string, init: RequestInit = {}) => fetch(base + path, { ...init, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(init.headers ?? {}) } });

  test('is off until switched on, and switching it on makes a key the app keeps in the keychain', async () => {
    const off = await (await call('/remote')).json();
    expect(off).toMatchObject({ enabled: false, listening: false, hasKey: false, key: null, pages: true });
    expect((await call('/settings', { method: 'PATCH', body: JSON.stringify({ 'remote.enabled': true, 'remote.port': 1024 }) })).status).toBe(200);
    await call('/settings', { method: 'PATCH', body: JSON.stringify({ 'remote.port': 1024 }) });
    engine.store.setSetting('remote.port', 0); // any free port, for the test
    const on = await (await call('/remote/key', { method: 'POST' })).json();
    expect(on).toMatchObject({ enabled: true, listening: true, hasKey: true });
    expect(on.key).toMatch(/^[\w-]{40,}$/);
    expect(stored.filter(([n]) => n === KEY_SECRET).length).toBe(2);
    expect(stored.at(-1)).toEqual([KEY_SECRET, on.key]);
    expect(on.urls[0]).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(await (await call('/secrets')).json()).toEqual({ set: [] });
  });

  test('serves the app, and the API under /api with the access key', async () => {
    const st = await (await call('/remote')).json();
    const at = st.urls[0] as string;
    const page = await fetch(`${at}/`);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(await page.text()).toContain('<title>openbot');

    expect((await fetch(`${at}/api/health`)).status).toBe(401);
    expect((await fetch(`${at}/api/health`, { headers: { authorization: `Bearer ${token}` } })).status).toBe(401); // the local token doesn't work there
    const key = { authorization: `Bearer ${st.key}` };
    const health = await fetch(`${at}/api/health`, { headers: key });
    expect(health.status).toBe(200);
    expect((await health.json()).viaTailnet).toBe(true);
    expect((await call('/health').then((r) => r.json())).viaTailnet).toBe(false);

    // Same origin only; the key and the sign-in callback stay on this PC.
    expect((await fetch(`${at}/api/chats`, { headers: { ...key, origin: 'https://evil.example' } })).status).toBe(403);
    expect((await fetch(`${at}/api/chats`, { headers: { ...key, origin: at } })).status).toBe(200);
    expect((await fetch(`${at}/api/remote`, { headers: key })).status).toBe(403);
    expect((await fetch(`${at}/api/remote/key`, { method: 'POST', headers: key })).status).toBe(403);
    expect((await fetch(`${at}/api/oauth/callback?code=1&state=2`)).status).toBe(404);
    const patch = await fetch(`${at}/api/settings`, { method: 'PATCH', headers: { ...key, 'content-type': 'application/json' }, body: JSON.stringify({ 'remote.enabled': false }) });
    expect(patch.status).toBe(403);
    expect((await fetch(`${at}/api/settings`, { method: 'PATCH', headers: { ...key, 'content-type': 'application/json' }, body: JSON.stringify({ theme: 'light' }) })).status).toBe(200);
  });

  test('turns away devices off the tailnet and other host names', async () => {
    const remote = engine.remote!;
    expect((await remote.handle(new Request('http://100.64.0.2:4848/'), '192.168.1.5')).status).toBe(403);
    expect((await remote.handle(new Request('http://evil.example:4848/'), '100.64.0.3')).status).toBe(421);
    expect((await remote.handle(new Request('http://desktop.tail1234.ts.net:4848/'), '100.64.0.3')).status).toBe(200);
    expect((await remote.handle(new Request('http://100.64.0.2:4848/', { method: 'POST' }), '100.64.0.3')).status).toBe(405);
  });

  test('a new key shuts out the old one, and switching off stops listening', async () => {
    const before = await (await call('/remote')).json();
    const after = await (await call('/remote/key', { method: 'POST' })).json();
    expect(after.key).not.toBe(before.key);
    const at = after.urls[0] as string;
    expect((await fetch(`${at}/api/chats`, { headers: { authorization: `Bearer ${before.key}` } })).status).toBe(401);
    expect((await fetch(`${at}/api/chats`, { headers: { authorization: `Bearer ${after.key}` } })).status).toBe(200);
    expect((await call('/secrets/remote.key', { method: 'PUT', body: JSON.stringify({ value: 'mine' }) })).status).toBe(400);

    await call('/settings', { method: 'PATCH', body: JSON.stringify({ 'remote.enabled': false }) });
    expect(await (await call('/remote')).json()).toMatchObject({ enabled: false, listening: false, hasKey: true });
    expect(await fetch(`${at}/`).then(() => 'answered', () => 'refused')).toBe('refused');
  });

  test('finds Ollama on the tailnet and runs the models there', async () => {
    const found = await (await call('/tailscale/ollama')).json();
    expect(found.running).toBe(true);
    expect(found.found.map((f: any) => [f.device.name, f.url, f.models])).toEqual([['desktop', 'http://100.64.0.2:11434', 1]]);
    expect(await (await call('/ollama/test', { method: 'POST', body: JSON.stringify({ url: 'http://100.64.0.2:11434' }) })).json()).toMatchObject({ ok: true, models: 1 });
    expect((await call('/ollama/test', { method: 'POST', body: JSON.stringify({ url: 'desktop:11434' }) })).status).toBe(400);

    expect((await call('/settings', { method: 'PATCH', body: JSON.stringify({ 'ollama.url': 'not an address' }) })).status).toBe(400);
    expect((await call('/settings', { method: 'PATCH', body: JSON.stringify({ 'ollama.url': 'http://100.64.0.2:11434/' }) })).status).toBe(200);
    expect(engine.ollama.base).toBe('http://100.64.0.2:11434');
    expect(engine.ollamaRemote).toBe(true);
    const health = await (await call('/health')).json();
    expect(health.ollama).toMatchObject({ reachable: true, url: 'http://100.64.0.2:11434', remote: true });
    const models = await (await call('/models')).json();
    const ready = models.models.filter((m: any) => m.local && m.ready).map((m: any) => m.id);
    expect(ready).toEqual(['gpt-oss:20b']);
    // No fit check against this PC's card: the models run on the other one.
    expect(models.models.every((m: any) => m.fit === undefined)).toBe(true);

    other.queue.push({ content: 'From the desktop.' });
    const chat = await (await call('/chats', { method: 'POST', body: JSON.stringify({ model: 'ollama/gpt-oss:20b' }) })).json();
    const text = await (await call(`/chats/${chat.id}/messages`, { method: 'POST', body: JSON.stringify({ text: 'hi' }) })).text();
    expect(text).toContain('From the desktop.');
    expect(other.requests.length).toBe(1);
    expect(fake.requests.length).toBe(0);

    await call('/settings', { method: 'PATCH', body: JSON.stringify({ 'ollama.url': '' }) });
    expect(engine.ollamaRemote).toBe(false);
    expect(engine.ollama.base).toBe(fake.url);
  });

  test('keys set through the API go to the keychain', async () => {
    stored.length = 0;
    await call('/secrets/openai', { method: 'PUT', body: JSON.stringify({ value: ' sk-test ' }) });
    await call('/secrets/openai', { method: 'DELETE' });
    expect(stored).toEqual([
      ['openai', 'sk-test'],
      ['openai', null],
    ]);
  });
});

describe('browser mode (the start scripts)', () => {
  test('serves the app and the API from one address on this PC', async () => {
    const fake = fakeOllama();
    const engine = testEngine(fake);
    const pages: WebFiles = new Map([['/index.html', new TextEncoder().encode('<!doctype html><title>openbot</title>')]]);
    const server = serve(engine, { port: 0, token: 't0k3n', web: pages, pages: true });
    const at = `http://127.0.0.1:${server.port}`;
    try {
      expect(await (await fetch(`${at}/`)).text()).toContain('<title>openbot');
      expect((await fetch(`${at}/api/health`)).status).toBe(401);
      const auth = { authorization: 'Bearer t0k3n', 'content-type': 'application/json' };
      expect((await fetch(`${at}/api/health`, { headers: auth })).status).toBe(200);
      expect((await fetch(`${at}/api/chats`, { method: 'POST', headers: { ...auth, origin: at }, body: '{}' })).status).toBe(201);
      expect((await fetch(`${at}/api/chats`, { method: 'POST', headers: { ...auth, origin: 'https://evil.example' }, body: '{}' })).status).toBe(403);
      // Local-only routes work here: this is the PC running openbot.
      expect((await fetch(`${at}/api/remote`, { headers: auth })).status).toBe(200);
      expect((await fetch(`${at}/chats`, { method: 'POST', headers: auth, body: '{}' })).status).toBe(405);
    } finally {
      await server.stop(true);
      await engine.close();
      fake.stop();
    }
  });
});
