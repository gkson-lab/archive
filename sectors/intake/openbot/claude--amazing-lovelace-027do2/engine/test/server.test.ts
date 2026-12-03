import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import type { Engine } from '../src/engine.ts';
import { serve } from '../src/server.ts';
import { fakeOllama, testEngine } from './helpers.ts';

let fake: ReturnType<typeof fakeOllama>;
let engine: Engine;
let server: ReturnType<typeof serve>;
let base: string;
const token = 'test-token-123';
const auth = { authorization: `Bearer ${token}` };

beforeAll(() => {
  fake = fakeOllama();
  engine = testEngine(fake);
  server = serve(engine, { port: 0, token });
  engine.port = server.port!;
  base = `http://127.0.0.1:${server.port}`;
});
afterAll(async () => {
  await server.stop(true);
  await engine.close();
  fake.stop();
});

const call = (path: string, init: RequestInit = {}) => fetch(base + path, { ...init, headers: { ...auth, 'content-type': 'application/json', ...(init.headers ?? {}) } });

/** Reads a server-sent event stream to its end. */
async function events(res: Response): Promise<any[]> {
  const text = await res.text();
  return text
    .split('\n\n')
    .filter((b) => b.startsWith('data: '))
    .map((b) => JSON.parse(b.slice(6)));
}

describe('the local API', () => {
  test('refuses requests without the token', async () => {
    expect((await fetch(`${base}/chats`)).status).toBe(401);
    expect((await fetch(`${base}/chats`, { headers: { authorization: 'Bearer wrong' } })).status).toBe(401);
    expect((await call('/chats')).status).toBe(200);
  });

  test('answers the desktop app’s origin and turns away websites', async () => {
    const pre = await fetch(`${base}/chats`, { method: 'OPTIONS', headers: { origin: 'tauri://localhost', 'access-control-request-method': 'POST' } });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-origin')).toBe('tauri://localhost');
    const evil = await fetch(`${base}/chats`, { headers: { ...auth, origin: 'https://evil.example' } });
    expect(evil.status).toBe(403);
  });

  test('a chat end to end: create, send, stream, read back', async () => {
    fake.queue.push({ content: 'Streaming works.' });
    const chat = await (await call('/chats', { method: 'POST', body: JSON.stringify({}) })).json();
    expect(chat.role_id).toBe('openbot');
    const res = await call(`/chats/${chat.id}/messages`, { method: 'POST', body: JSON.stringify({ text: 'test' }) });
    expect(res.headers.get('content-type')).toBe('text/event-stream');
    const ev = await events(res);
    expect(ev[0].type).toBe('start');
    expect(ev.filter((e) => e.type === 'delta').map((e) => e.text).join('')).toBe('Streaming works.');
    expect(ev.at(-1).type).toBe('done');
    const back = await (await call(`/chats/${chat.id}`)).json();
    expect(back.messages.map((m: any) => m.content)).toEqual(['test', 'Streaming works.']);
  });

  test('bad input is a 400 with a reason', async () => {
    const chat = await (await call('/chats', { method: 'POST', body: '{}' })).json();
    const empty = await call(`/chats/${chat.id}/messages`, { method: 'POST', body: JSON.stringify({ text: '   ' }) });
    expect(empty.status).toBe(400);
    expect((await empty.json()).error).toContain('empty');
    const badSetting = await call('/settings', { method: 'PATCH', body: JSON.stringify({ think: 'max' }) });
    expect(badSetting.status).toBe(400);
    const unknown = await call('/settings', { method: 'PATCH', body: JSON.stringify({ nope: 1 }) });
    expect(unknown.status).toBe(400);
    expect((await call('/chats/nope')).status).toBe(404);
  });

  test('settings, agents, memory and personalities', async () => {
    expect((await call('/settings', { method: 'PATCH', body: JSON.stringify({ think: 'high', profanity: true }) })).status).toBe(200);
    expect(await (await call('/settings')).json()).toMatchObject({ think: 'high', profanity: true });
    const imported = await call('/roles/import', { method: 'POST', headers: { 'content-type': 'text/yaml' }, body: 'name: Tester\nmodel: qwen3:8b\n' });
    expect(imported.status).toBe(201);
    expect((await imported.json()).id).toBe('tester');
    const exported = await (await call('/roles/tester/export')).text();
    expect(exported).toContain('name: Tester');
    const mem = await call('/memory', { method: 'POST', body: JSON.stringify({ scope: 'tester', text: 'Testers test.' }) });
    expect(mem.status).toBe(201);
    const id = (await mem.json()).id;
    expect((await (await call(`/memory/${id}/promote`, { method: 'POST' })).json()).scope).toBe('shared');
    expect((await (await call('/personas')).json()).map((p: any) => p.id)).toContain('fun');
  });

  test('keys are taken but never given back', async () => {
    await call('/secrets/openai', { method: 'PUT', body: JSON.stringify({ value: 'sk-test' }) });
    const listed = await (await call('/secrets')).json();
    expect(listed.set).toContain('openai');
    expect(JSON.stringify(listed)).not.toContain('sk-test');
    await call('/secrets/openai', { method: 'DELETE' });
  });

  test('the sign-in callback needs no token but only accepts a sign-in openbot started', async () => {
    const res = await fetch(`${base}/oauth/callback?code=abc&state=forged`);
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('not one openbot started');
  });

  test('lists models with what is downloaded', async () => {
    const m = await (await call('/models')).json();
    const four = m.models.find((x: any) => x.ref === 'ollama/qwen3:4b-instruct');
    expect(four.ready).toBe(true);
    expect(m.models.find((x: any) => x.ref === 'ollama/qwen3:14b').ready).toBe(false);
    // Cloud models appear only once their key is set.
    expect(m.models.some((x: any) => x.provider === 'anthropic')).toBe(false);
  });
});
