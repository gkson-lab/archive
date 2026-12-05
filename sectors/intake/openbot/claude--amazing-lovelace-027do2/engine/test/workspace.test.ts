// The workspace features: pinned chats, search across chats, Markdown export, comparing models, signing in with
// OpenRouter and checking a key before keeping it. Cloud services are faked through the engine's fetch.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import type { Engine } from '../src/engine.ts';
import { serve } from '../src/server.ts';
import { fakeOllama, testEngine } from './helpers.ts';

let fake: ReturnType<typeof fakeOllama>;
let engine: Engine;
let server: ReturnType<typeof serve>;
let base: string;
const token = 'test-token-ws';
const exchanges: any[] = [];

/** OpenRouter, OpenAI and Anthropic as far as the engine needs them. Anything else goes to the real fetch. */
const cloud = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const req = new Request(input, init);
  const url = new URL(req.url);
  const bearer = req.headers.get('authorization');
  if (url.href === 'https://openrouter.ai/api/v1/auth/keys') {
    const b = await req.json();
    exchanges.push(b);
    return b.code === 'good-code' ? Response.json({ key: 'sk-or-from-sign-in' }) : Response.json({ error: { message: 'Invalid code' } }, { status: 403 });
  }
  if (url.href === 'https://openrouter.ai/api/v1/key') return bearer === 'Bearer sk-or-good' ? Response.json({ data: { label: 'x' } }) : new Response('{}', { status: 401 });
  if (url.href === 'https://openrouter.ai/api/v1/models') return Response.json({ data: [{ id: 'openai/gpt-5' }, { id: 'anthropic/claude-sonnet-5-5' }] });
  if (url.href === 'https://api.openai.com/v1/models') {
    if (bearer !== 'Bearer sk-good-openai') return Response.json({ error: { message: 'Incorrect API key' } }, { status: 401 });
    return Response.json({ data: ['gpt-5', 'gpt-5-mini', 'whisper-1', 'dall-e-3', 'text-embedding-3-small'].map((id) => ({ id })) });
  }
  if (url.hostname === 'api.anthropic.com' && url.pathname === '/v1/models') {
    if (req.headers.get('x-api-key') !== 'sk-ant-good' && bearer !== 'Bearer sk-ant-good') return Response.json({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, { status: 401 });
    const data = [{ type: 'model', id: 'claude-sonnet-5-5', display_name: 'Claude Sonnet 5.5', created_at: '2026-01-01T00:00:00Z' }];
    return Response.json({ data, has_more: false, first_id: data[0]!.id, last_id: data[0]!.id });
  }
  return fetch(req);
}) as typeof fetch;

beforeAll(() => {
  fake = fakeOllama();
  engine = testEngine(fake, { fetch: cloud });
  server = serve(engine, { port: 0, token });
  engine.port = server.port!;
  base = `http://127.0.0.1:${server.port}`;
});
afterAll(async () => {
  await server.stop(true);
  await engine.close();
  fake.stop();
});

const call = (path: string, init: RequestInit = {}) => fetch(base + path, { ...init, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(init.headers ?? {}) } });
const post = (path: string, body: unknown) => call(path, { method: 'POST', body: JSON.stringify(body) });

/** Starts a chat and waits for its first answer. */
async function chatWith(text: string, answer: string): Promise<string> {
  fake.queue.push({ content: answer });
  const chat = await (await post('/chats', {})).json();
  await (await post(`/chats/${chat.id}/messages`, { text })).text();
  return chat.id;
}

describe('the chat list', () => {
  test('pinned chats come first, and pinning keeps the date', async () => {
    const a = await chatWith('first chat about tides', 'Tides follow the moon.');
    const b = await chatWith('second chat about bread', 'Bread needs time.');
    let list = await (await call('/chats')).json();
    expect(list.map((c: any) => c.id).slice(0, 2)).toEqual([b, a]);
    const before = list.find((c: any) => c.id === a).updated_at;
    const pinned = await (await call(`/chats/${a}`, { method: 'PATCH', body: JSON.stringify({ pinned: true }) })).json();
    expect(pinned.pinned).toBe(1);
    expect(pinned.updated_at).toBe(before);
    list = await (await call('/chats')).json();
    expect(list[0].id).toBe(a);
    await call(`/chats/${a}`, { method: 'PATCH', body: JSON.stringify({ pinned: false }) });
    list = await (await call('/chats')).json();
    expect(list[0].id).toBe(b);
  });

  test('search finds words in questions and answers, by prefix, and forgets deleted chats', async () => {
    const id = await chatWith('How do volcanoes form?', 'Magma rises through cracks in the crust.');
    let r = (await (await call('/search?q=volcan')).json()).results;
    expect(r.map((x: any) => x.chat_id)).toContain(id);
    expect(r.find((x: any) => x.chat_id === id).snippet).toContain('\u0002volcanoes\u0003');
    r = (await (await call('/search?q=magma%20crust')).json()).results;
    expect(r[0].chat_id).toBe(id);
    expect((await (await call('/search?q=%22%29%28*')).json()).results).toEqual([]);
    await call(`/chats/${id}`, { method: 'DELETE' });
    r = (await (await call('/search?q=magma')).json()).results;
    expect(r.some((x: any) => x.chat_id === id)).toBe(false);
  });

  test('search matches titles too', async () => {
    const id = await chatWith('Plan a picnic menu', 'Sandwiches.');
    await call(`/chats/${id}`, { method: 'PATCH', body: JSON.stringify({ title: 'Summer outing' }) });
    const r = (await (await call('/search?q=outing')).json()).results;
    expect(r[0]).toMatchObject({ chat_id: id, title: 'Summer outing' });
  });

  test('a chat exports as Markdown', async () => {
    fake.queue.push({ content: 'Paris is the capital.', reasoning: 'Easy one.' });
    const chat = await (await post('/chats', {})).json();
    await (await post(`/chats/${chat.id}/messages`, { text: 'Capital of France?', think: 'low' })).text();
    const { name, text } = await (await call(`/chats/${chat.id}/export`)).json();
    expect(name).toBe('Capital of France.md');
    expect(text).toStartWith('# Capital of France?');
    expect(text).toContain('## You\n\nCapital of France?');
    expect(text).toContain('Paris is the capital.');
  });
});

describe('comparing models', () => {
  test('two models answer side by side; keeping one replaces the chat it started from', async () => {
    const src = await chatWith('Name a color', 'Blue.');
    await call(`/chats/${src}`, { method: 'PATCH', body: JSON.stringify({ pinned: true, title: 'Colors' }) });
    fake.queue.push({ content: 'Red.' }, { content: 'Green.' });
    const res = await post('/compare', { chatId: src, text: 'Another one?', models: ['ollama/qwen3:4b-instruct', 'ollama/qwen3:8b'] });
    expect(res.status).toBe(201);
    const { group, chats } = await res.json();
    expect(chats).toHaveLength(2);
    // Hidden from the list until kept.
    const ids = (await (await call('/chats')).json()).map((c: any) => c.id);
    expect(ids).not.toContain(chats[0].id);
    for (let i = 0; i < 100; i++) {
      const g = await (await call(`/compare/${group}`)).json();
      if (g.chats.every((c: any) => !c.running)) break;
      await Bun.sleep(20);
    }
    const both = await Promise.all(chats.map(async (c: any) => (await (await call(`/chats/${c.id}`)).json()).messages));
    for (const m of both) expect(m.filter((x: any) => x.role === 'user').map((x: any) => x.content)).toEqual(['Name a color', 'Another one?']);
    const kept = await (await post(`/compare/${group}/keep`, { chatId: chats[1].id, replace: src })).json();
    expect(kept).toMatchObject({ id: chats[1].id, title: 'Colors', pinned: 1, compare: null });
    const list = (await (await call('/chats')).json()).map((c: any) => c.id);
    expect(list[0]).toBe(chats[1].id);
    expect(list).not.toContain(src);
    expect(list).not.toContain(chats[0].id);
    expect((await call(`/compare/${group}`)).status).toBe(404);
  });

  test('asks for two or three different models', async () => {
    expect((await post('/compare', { text: 'hi', models: ['ollama/qwen3:8b', 'ollama/qwen3:8b'] })).status).toBe(400);
  });

  test('a comparison left unkept is dropped at the next start', async () => {
    fake.queue.push({ content: 'A' }, { content: 'B' });
    const { group } = await (await post('/compare', { text: 'Quick one', models: ['ollama/qwen3:4b-instruct', 'ollama/qwen3:8b'] })).json();
    for (let i = 0; i < 100 && (await (await call(`/compare/${group}`)).json()).chats.some((c: any) => c.running); i++) await Bun.sleep(20);
    expect(engine.store.dropUnkeptComparisons()).toBe(2);
  });
});

describe('connecting GPT, Claude and OpenRouter', () => {
  test('signing in with OpenRouter keeps the key it hands back', async () => {
    const { url } = await (await post('/providers/openrouter/sign-in', {})).json();
    const auth = new URL(url);
    expect(auth.origin + auth.pathname).toBe('https://openrouter.ai/auth');
    expect(auth.searchParams.get('code_challenge_method')).toBe('S256');
    const callback = new URL(auth.searchParams.get('callback_url')!);
    expect(callback.origin).toBe(`http://localhost:${server.port}`);
    // The browser comes back without the engine's token.
    const back = await fetch(`${base}${callback.pathname}?code=good-code`);
    expect(back.status).toBe(200);
    expect(await back.text()).toContain('Signed in to OpenRouter');
    const sent = exchanges.at(-1);
    expect(createHash('sha256').update(sent.code_verifier).digest('base64url')).toBe(auth.searchParams.get('code_challenge') ?? '');
    expect(engine.secrets.get('openrouter')).toBe('sk-or-from-sign-in');
    // The same sign-in can't be used twice, and made-up ones are refused.
    expect((await fetch(`${base}${callback.pathname}?code=good-code`)).status).toBe(400);
    expect((await fetch(`${base}/oauth/openrouter/made-up?code=good-code`)).status).toBe(400);
  });

  test('a refused code leaves no key behind', async () => {
    engine.persistSecret('openrouter', null);
    const { url } = await (await post('/providers/openrouter/sign-in', {})).json();
    const callback = new URL(new URL(url).searchParams.get('callback_url')!);
    const back = await fetch(`${base}${callback.pathname}?code=bad-code`);
    expect(back.status).toBe(400);
    expect(await back.text()).toContain('Invalid code');
    expect(engine.secrets.get('openrouter')).toBeNull();
  });

  test('a key is checked before it is kept', async () => {
    const bad = await post('/providers/openai/check', { key: 'sk-wrong-openai' });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toContain('refused');
    expect(engine.secrets.get('openai')).toBeNull();
    const good = await (await post('/providers/openai/check', { key: 'sk-good-openai' })).json();
    expect(good.models).toEqual(['gpt-5-mini', 'gpt-5']);
    expect(engine.secrets.get('openai')).toBe('sk-good-openai');
  });

  test('Claude and OpenRouter keys are checked the same way', async () => {
    expect((await post('/providers/anthropic/check', { key: 'sk-ant-wrong' })).status).toBe(400);
    expect((await (await post('/providers/anthropic/check', { key: 'sk-ant-good' })).json()).models).toEqual(['Claude Sonnet 5.5']);
    expect((await post('/providers/openrouter/check', { key: 'sk-or-wrong' })).status).toBe(400);
    expect((await (await post('/providers/openrouter/check', { key: 'sk-or-good', save: false })).json()).models).toContain('openai/gpt-5');
    expect((await post('/providers/ollama/check', { key: 'whatever-key' })).status).toBe(400);
  });
});
