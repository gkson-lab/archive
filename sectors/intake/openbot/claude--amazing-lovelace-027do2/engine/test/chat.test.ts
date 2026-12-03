import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Engine } from '../src/engine.ts';
import { textOf } from '../src/types.ts';
import { fakeOllama, finish, next, offered, testEngine } from './helpers.ts';

let fake: ReturnType<typeof fakeOllama>;
let engine: Engine;

beforeEach(() => {
  fake = fakeOllama();
  engine = testEngine(fake);
});
afterEach(async () => {
  await engine.close();
  fake.stop();
});

const userText = (body: any): string => textOf(body.messages.findLast((m: any) => m.role === 'user').content as never);
/** All the streamed text of one kind, joined. */
const streamed = (events: { type: string; text?: unknown }[], type: 'delta' | 'reasoning') =>
  events
    .filter((e) => e.type === type)
    .map((e) => e.text)
    .join('');

describe('a turn', () => {
  test('streams the answer and stores both messages', async () => {
    fake.queue.push({ content: 'Hello there, friend.' });
    const chat = engine.chats.create();
    const events = await finish(engine.chats.send(chat.id, { text: 'Say hello' }));
    expect(streamed(events, 'delta')).toBe('Hello there, friend.');
    expect(events.at(-1)).toMatchObject({ type: 'done', stopped: false });
    const stored = engine.chats.get(chat.id)!;
    expect(stored.messages.map((m) => [m.role, m.content])).toEqual([
      ['user', 'Say hello'],
      ['assistant', 'Hello there, friend.'],
    ]);
    expect(stored.chat.title).toBe('Say hello');
    // The default agent uses the default model.
    expect(fake.requests[0].model).toBe('qwen3:4b-instruct');
  });

  test('keeps the system prompt fixed and sends earlier turns exactly as stored', async () => {
    const chat = engine.chats.create();
    fake.queue.push({ content: 'one' }, { content: 'two' });
    await finish(engine.chats.send(chat.id, { text: 'first' }));
    await finish(engine.chats.send(chat.id, { text: 'second' }));
    const [a, b] = fake.requests;
    expect(b.messages[0]).toEqual(a.messages[0]);
    expect(b.messages[1]).toEqual(a.messages[1]);
    expect(b.messages[2]).toEqual({ role: 'assistant', content: 'one' });
    expect(userText(b)).toContain('<context>\nTime: ');
    expect(userText(b).endsWith('second')).toBe(true);
  });

  test('puts recalled memories in the context, own memory first', async () => {
    await engine.memory.save('shared', 'The person lives in Lisbon.', null);
    await engine.memory.save('openbot', 'The person prefers metric units.', null);
    await engine.memory.save('coder', 'The project uses Rust.', null);
    const chat = engine.chats.create();
    const events = await finish(engine.chats.send(chat.id, { text: 'What units and city?' }));
    const text = userText(fake.requests[0]);
    expect(text.indexOf('metric units')).toBeLessThan(text.indexOf('Lisbon'));
    // Another agent's private memory is not read.
    expect(text).not.toContain('Rust');
    expect(events.find((e) => e.type === 'memories')).toBeTruthy();
  });

  test('turns reasoning into its own stream and times it', async () => {
    fake.queue.push({ reasoning: 'Let me think about this carefully.', content: 'Answer.' });
    const chat = engine.chats.create({ model: 'ollama/qwen3:8b' });
    const events = await finish(engine.chats.send(chat.id, { text: 'Hard question', think: 'high' }));
    expect(streamed(events, 'reasoning')).toBe('Let me think about this carefully.');
    const answer = engine.chats.get(chat.id)!.messages[1]!;
    expect(answer.reasoning).toBe('Let me think about this carefully.');
    expect(typeof answer.meta.thoughtMs).toBe('number');
  });

  test('maps Think to each local model', async () => {
    const send = async (model: string, think: 'off' | 'high') => {
      const chat = engine.chats.create({ model });
      await finish(engine.chats.send(chat.id, { text: 'hi', think }));
      return fake.requests.at(-1);
    };
    expect((await send('ollama/gpt-oss:20b', 'off')).reasoning_effort).toBe('low');
    expect((await send('ollama/gpt-oss:20b', 'high')).reasoning_effort).toBe('high');
    expect((await send('ollama/qwen3:8b', 'off')).reasoning_effort).toBe('none');
    expect((await send('ollama/qwen3:8b', 'high')).reasoning_effort).toBeUndefined();
    expect((await send('ollama/qwen3:4b-instruct', 'off')).reasoning_effort).toBeUndefined();
  });

  test('falls back to a downloaded model and says so', async () => {
    const chat = engine.chats.create({ model: 'ollama/qwen3:14b' });
    const events = await finish(engine.chats.send(chat.id, { text: 'hi' }));
    expect(fake.requests[0].model).toBe('qwen3:4b-instruct');
    expect(String(events.find((e) => e.type === 'note')?.text)).toContain("Qwen3 14B isn't downloaded");
  });

  test('a stopped answer keeps what was written', async () => {
    fake.queue.push({ content: 'never', delayMs: 3000 });
    const chat = engine.chats.create();
    const turn = engine.chats.send(chat.id, { text: 'slow' });
    await Bun.sleep(100);
    expect(engine.chats.stop(chat.id)).toBe(true);
    const events = await finish(turn);
    expect(events.at(-1)).toMatchObject({ type: 'done', stopped: true });
  });

  test('refuses a second message while answering', async () => {
    fake.queue.push({ content: 'slow', delayMs: 300 });
    const chat = engine.chats.create();
    const turn = engine.chats.send(chat.id, { text: 'one' });
    expect(() => engine.chats.send(chat.id, { text: 'two' })).toThrow('still answering');
    await finish(turn);
  });

  test('retry answers the last message again', async () => {
    fake.queue.push({ content: 'first try' }, { content: 'second try' });
    const chat = engine.chats.create();
    await finish(engine.chats.send(chat.id, { text: 'question' }));
    await finish(engine.chats.retry(chat.id));
    expect(engine.chats.get(chat.id)!.messages.map((m) => m.content)).toEqual(['question', 'second try']);
    expect(userText(fake.requests[1])).toBe(userText(fake.requests[0]));
  });
});

describe('permissions', () => {
  test('a denied capability is never offered', async () => {
    const chat = engine.chats.create({ roleId: 'planner' });
    await finish(engine.chats.send(chat.id, { text: 'plan my week' }));
    const tools = offered(fake.requests[0]);
    expect(tools).toContain('web_search');
    expect(tools).not.toContain('run_command');
    expect(tools).not.toContain('read_file');
  });

  test('file and shell tools need a folder', async () => {
    const chat = engine.chats.create({ roleId: 'coder' });
    await finish(engine.chats.send(chat.id, { text: 'hi' }));
    expect(offered(fake.requests[0])).not.toContain('read_file');
    const dir = mkdtempSync(join(tmpdir(), 'openbot-folder-'));
    engine.roles.save({ ...engine.roles.get('coder')!, folders: [dir] });
    await finish(engine.chats.send(chat.id, { text: 'again' }));
    expect(offered(fake.requests[1])).toEqual(expect.arrayContaining(['read_file', 'write_file', 'run_command']));
  });

  test('ask waits for the person, and allow runs the tool', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'openbot-folder-'));
    engine.roles.save({ ...engine.roles.get('coder')!, folders: [dir] });
    fake.queue.push({ toolCalls: [{ name: 'write_file', arguments: { path: 'note.txt', content: 'hi' } }] }, { content: 'Wrote it.' });
    const chat = engine.chats.create({ roleId: 'coder' });
    const turn = engine.chats.send(chat.id, { text: 'write a note' });
    const ask = await next(turn, 'approval');
    expect(ask.summary).toBe('Write note.txt (1 lines)');
    await Bun.sleep(50);
    expect(() => readFileSync(join(dir, 'note.txt'))).toThrow();
    expect(engine.approvals.decide(String(ask.id), 'allow')).toBe(true);
    await finish(turn);
    expect(readFileSync(join(dir, 'note.txt'), 'utf8')).toBe('hi');
    const toolResult = fake.requests[1].messages.find((m: any) => m.role === 'tool');
    expect(toolResult.content).toContain('Created note.txt');
  });

  test('deny tells the model, and the tool never runs', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'openbot-folder-'));
    engine.roles.save({ ...engine.roles.get('coder')!, folders: [dir] });
    fake.queue.push({ toolCalls: [{ name: 'run_command', arguments: { command: 'touch ran.txt' } }] }, { content: 'Okay.' });
    const chat = engine.chats.create({ roleId: 'coder' });
    const turn = engine.chats.send(chat.id, { text: 'run it' });
    const ask = await next(turn, 'approval');
    engine.approvals.decide(String(ask.id), 'deny');
    await finish(turn);
    expect(() => readFileSync(join(dir, 'ran.txt'))).toThrow();
    expect(fake.requests[1].messages.find((m: any) => m.role === 'tool').content).toContain('declined');
  });

  test('always allow saves the permission on the agent', async () => {
    fake.queue.push({ toolCalls: [{ name: 'memory_save', arguments: { fact: 'The person likes tea.' } }] }, { content: 'Noted.' });
    const chat = engine.chats.create({ roleId: 'researcher' });
    const turn = engine.chats.send(chat.id, { text: 'I like tea' });
    const ask = await next(turn, 'approval');
    engine.approvals.decide(String(ask.id), 'always');
    await finish(turn);
    expect(engine.roles.get('researcher')!.permissions.memory).toBe('allow');
    expect(engine.memory.list('researcher').map((m) => m.text)).toEqual(['The person likes tea.']);
  });

  test('stopping while asked leaves a conversation the model accepts', async () => {
    fake.queue.push({ toolCalls: [{ name: 'memory_save', arguments: { fact: 'x is y' } }] });
    const chat = engine.chats.create({ roleId: 'researcher' });
    const turn = engine.chats.send(chat.id, { text: 'remember' });
    await next(turn, 'approval');
    engine.chats.stop(chat.id);
    await finish(turn);
    expect(engine.approvals.waiting()).toEqual([]);
    fake.queue.push({ content: 'fine' });
    await finish(engine.chats.send(chat.id, { text: 'next' }));
    const msgs = fake.requests.at(-1).messages;
    const call = msgs.find((m: any) => m.tool_calls);
    const answer = msgs.find((m: any) => m.role === 'tool');
    expect(answer.tool_call_id).toBe(call.tool_calls[0].id);
  });

  test('bad arguments go back to the model instead of running', async () => {
    fake.queue.push({ toolCalls: [{ name: 'memory_search', arguments: { q: 'wrong field' } }] }, { content: 'Sorry.' });
    const chat = engine.chats.create();
    await finish(engine.chats.send(chat.id, { text: 'search memory' }));
    expect(fake.requests[1].messages.find((m: any) => m.role === 'tool').content).toContain("don't fit memory_search");
  });

  test('the last step must answer in words', async () => {
    engine.roles.save({ ...engine.roles.get('openbot')!, max_steps: 2 });
    fake.queue.push({ toolCalls: [{ name: 'memory_search', arguments: { query: 'anything' } }] }, { content: 'Done.' });
    const chat = engine.chats.create();
    await finish(engine.chats.send(chat.id, { text: 'go' }));
    expect(fake.requests[0].tools).toBeDefined();
    expect(fake.requests[1].tools).toBeUndefined();
  });
});

describe('agents working together', () => {
  test('delegate hands a task to another agent and returns its answer', async () => {
    fake.queue.push(
      { toolCalls: [{ name: 'delegate', arguments: { agent: 'writer', task: 'Write a two-word slogan for tea.' } }] },
      (body) => {
        expect(body.messages[0].content).toContain('You are Writer');
        // The agent it asked can't hand the task on again.
        expect(offered(body)).not.toContain('delegate');
        return { content: 'Steep happiness.' };
      },
      { content: 'Writer suggests: Steep happiness.' },
    );
    const chat = engine.chats.create();
    const events = await finish(engine.chats.send(chat.id, { text: 'Get me a slogan' }));
    expect(events.some((e) => e.type === 'delegate_start' && e.agent === 'writer')).toBe(true);
    expect(fake.requests[1].model).toBe('qwen3:8b');
    expect(fake.requests[2].messages.find((m: any) => m.role === 'tool').content).toContain('Writer answered:\nSteep happiness.');
    const tool = engine.chats.get(chat.id)!.messages.find((m) => m.role === 'tool')!;
    expect((tool.meta.steps as unknown[]).length).toBeGreaterThan(0);
  });

  test('@agent at the start hands the message to that agent', async () => {
    fake.queue.push((body) => {
      expect(body.messages[0].content).toContain('You are Writer');
      return { content: 'A crisp line.' };
    });
    const chat = engine.chats.create();
    await finish(engine.chats.send(chat.id, { text: '@writer give me a line' }));
    const stored = engine.chats.get(chat.id)!.messages;
    expect(stored[1]).toMatchObject({ role: 'assistant', content: 'A crisp line.', meta: { agent: 'writer' } });
    expect(userText(fake.requests[0]).endsWith('give me a line')).toBe(true);
  });
});

describe('modes', () => {
  test('DeepSearch plans, searches, reads and cites', async () => {
    await engine.close();
    const pages: Record<string, string> = {
      'https://example.org/a': '<html><title>Page A</title><body><p>' + 'Alpha facts. '.repeat(40) + '</p></body></html>',
      'https://example.org/b': '<html><title>Page B</title><body><p>' + 'Beta facts. '.repeat(40) + '</p></body></html>',
    };
    const web = async (url: string | URL | Request) => {
      const u = String(url);
      if (u.startsWith('https://html.duckduckgo.com')) {
        const q = new URL(u).searchParams.get('q') ?? '';
        const link = q.includes('alpha') ? 'https://example.org/a' : 'https://example.org/b';
        return new Response(`<a class="result__a" href="${link}">Result for ${q}</a><a class="result__snippet">snippet</a>`, { headers: { 'content-type': 'text/html' } });
      }
      if (pages[u]) return new Response(pages[u], { headers: { 'content-type': 'text/html' } });
      return new Response('nope', { status: 404 });
    };
    engine = testEngine(fake, { web: { fetch: web as typeof fetch, resolveHost: async () => '93.184.216.34' } });
    fake.queue.push({ content: 'alpha query\nbeta query' }, (body) => {
      const text = userText(body);
      expect(text).toContain('[1] Result for alpha query');
      expect(text).toContain('Alpha facts.');
      return { content: 'Alpha and beta [1][2].' };
    });
    const chat = engine.chats.create();
    const events = await finish(engine.chats.send(chat.id, { text: 'Tell me about alpha and beta', deepSearch: true }));
    const steps = events.filter((e) => e.type === 'step');
    expect(steps.map((s) => s.kind)).toEqual(['plan', 'search', 'search', 'read', 'read']);
    const user = engine.chats.get(chat.id)!.messages[0]!;
    expect((user.meta.sources as { url: string }[]).map((s) => s.url)).toEqual(['https://example.org/a', 'https://example.org/b']);
  });

  test('a text attachment goes into the context', async () => {
    const chat = engine.chats.create();
    await finish(engine.chats.send(chat.id, { text: 'Summarise', attachments: [{ name: 'notes.md', mime: 'text/markdown', data: Buffer.from('# Notes\nThe launch is on Friday.').toString('base64') }] }));
    expect(userText(fake.requests[0])).toContain('The launch is on Friday.');
    const user = engine.chats.get(chat.id)!.messages[0]!;
    const files = user.meta.attachments as { id: number; name: string }[];
    expect(files[0]!.name).toBe('notes.md');
    expect(new TextDecoder().decode(engine.store.file(files[0]!.id)!.data)).toContain('Friday');
  });

  test('an image for a model that cannot see, with no vision model downloaded, is explained', async () => {
    const chat = engine.chats.create();
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    await finish(engine.chats.send(chat.id, { text: 'What is this?', attachments: [{ name: 'dot.png', mime: 'image/png', data: png }] }));
    expect(userText(fake.requests[0])).toContain("[dot.png: an image. This model can't see images");
  });

  test('an image goes to the vision model first when the chat model cannot see', async () => {
    fake.installed.push('gemma3:12b');
    fake.queue.push(
      (body) => {
        expect(body.model).toBe('gemma3:12b');
        return { content: 'A single red dot.' };
      },
      { content: 'It is a red dot.' },
    );
    const chat = engine.chats.create();
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    await finish(engine.chats.send(chat.id, { text: 'What is this?', attachments: [{ name: 'dot.png', mime: 'image/png', data: png }] }));
    expect(userText(fake.requests[1])).toContain('A single red dot.');
  });

  test('unreadable files are refused before anything is stored', () => {
    const chat = engine.chats.create();
    expect(() => engine.chats.send(chat.id, { text: 'x', attachments: [{ name: 'app.exe', mime: 'application/octet-stream', data: 'AAAA' }] })).toThrow("can't read app.exe");
    expect(engine.chats.get(chat.id)!.messages).toEqual([]);
  });

  test('the fun personality follows the swearing setting', () => {
    const quiet = engine.chats.create({ personaId: 'fun' });
    expect(quiet.system).toContain('Do not swear.');
    engine.store.setSetting('profanity', true);
    const loud = engine.chats.create({ personaId: 'fun' });
    expect(loud.system).toContain('Mild swearing is fine');
  });

  test('a user copy of a settings file replaces the default', async () => {
    await engine.close();
    engine = testEngine(fake);
    const dir = engine.config.dataDir!;
    writeFileSync(join(dir, 'config', 'personas.yaml'), 'personas:\n  - id: default\n    name: Plain\n    prompt: Speak plainly.\n');
    await engine.close();
    const { Engine } = await import('../src/engine.ts');
    engine = new Engine({ dataDir: dir, hardware: null });
    expect(engine.config.personas.map((p) => p.name)).toEqual(['Plain']);
  });
});
