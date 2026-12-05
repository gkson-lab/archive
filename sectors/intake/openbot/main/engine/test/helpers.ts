// A fake Ollama for tests: its native API (/api/...) and its OpenAI-compatible chat API (/v1/...), answering from a
// script. Every chat request is recorded so tests can check what the engine sent.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Turn } from '../src/chat.ts';
import { Engine, type EngineOptions } from '../src/engine.ts';
import type { EngineEvent } from '../src/types.ts';

export interface Reply {
  content?: string;
  reasoning?: string;
  /** Written inside <think> tags, as some runtimes serve Qwen. */
  thinkTags?: string;
  toolCalls?: { name: string; arguments: unknown }[];
  /** Waits before answering (to test stopping). */
  delayMs?: number;
}
export type Scripted = Reply | ((body: any) => Reply);

/** A vector for a text: its words hashed into 64 numbers, so texts that share words point the same way. */
export function bagOfWords(text: string): number[] {
  const v = new Array(64).fill(0);
  for (const w of text.toLowerCase().replace(/^search_(query|document): /, '').match(/[a-z0-9]{3,}/g) ?? []) {
    let h = 0;
    for (const ch of w) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    v[h % 64] += 1;
  }
  return v;
}

export function fakeOllama(o: { installed?: string[]; embed?: boolean } = {}) {
  const queue: Scripted[] = [];
  const requests: any[] = [];
  const installed = o.installed ?? ['qwen3:4b-instruct', 'qwen3:8b', 'gpt-oss:20b'];
  const server = Bun.serve({
    port: 0,
    idleTimeout: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === '/api/version') return Response.json({ version: '0.13.0' });
      if (url.pathname === '/api/tags') return Response.json({ models: installed.map((name) => ({ name, size: 2e9 })) });
      if (url.pathname === '/api/ps') return Response.json({ models: [] });
      if (url.pathname === '/api/embed') {
        if (!o.embed) return new Response('model not found', { status: 404 });
        const b: any = await req.json();
        return Response.json({ embeddings: b.input.map(bagOfWords) });
      }
      if (url.pathname === '/v1/chat/completions') {
        const body: any = await req.json();
        requests.push(body);
        const next = queue.shift() ?? { content: 'ok' };
        const r = typeof next === 'function' ? next(body) : next;
        if (r.delayMs) await Bun.sleep(r.delayMs);
        const calls = (r.toolCalls ?? []).map((c, i) => ({ id: `call_${requests.length}_${i}`, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.arguments) } }));
        const text = (r.thinkTags ? `<think>${r.thinkTags}</think>` : '') + (r.content ?? '');
        if (!body.stream) {
          return Response.json({
            choices: [{ message: { role: 'assistant', content: text, reasoning: r.reasoning, tool_calls: calls.length ? calls : undefined }, finish_reason: calls.length ? 'tool_calls' : 'stop' }],
            usage: { prompt_tokens: 10, completion_tokens: 5 },
          });
        }
        const chunks: any[] = [];
        if (r.reasoning) for (const piece of r.reasoning.match(/.{1,8}/gs) ?? []) chunks.push({ choices: [{ delta: { reasoning: piece } }] });
        for (const piece of text.match(/.{1,6}/gs) ?? []) chunks.push({ choices: [{ delta: { content: piece } }] });
        calls.forEach((c, i) => {
          const args = c.function.arguments;
          chunks.push({ choices: [{ delta: { tool_calls: [{ index: i, id: c.id, function: { name: c.function.name, arguments: args.slice(0, 5) } }] } }] });
          chunks.push({ choices: [{ delta: { tool_calls: [{ index: i, function: { arguments: args.slice(5) } }] } }] });
        });
        chunks.push({ choices: [{ delta: {}, finish_reason: calls.length ? 'tool_calls' : 'stop' }] });
        chunks.push({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 } });
        const enc = new TextEncoder();
        return new Response(
          new ReadableStream({
            async start(c) {
              for (const ch of chunks) c.enqueue(enc.encode(`data: ${JSON.stringify(ch)}\n\n`));
              c.enqueue(enc.encode('data: [DONE]\n\n'));
              c.close();
            },
          }),
          { headers: { 'content-type': 'text/event-stream' } },
        );
      }
      return new Response('not found', { status: 404 });
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    queue,
    requests,
    installed,
    stop: () => server.stop(true),
  };
}

/** An engine whose data folder is a fresh temporary one, with Ollama pointed at the fake. */
export function testEngine(fake: { url: string }, extra: Partial<EngineOptions> = {}): Engine {
  const dir = mkdtempSync(join(tmpdir(), 'openbot-test-'));
  mkdirSync(join(dir, 'config'));
  const models = readFileSync(join(import.meta.dir, '..', '..', 'config', 'models.yaml'), 'utf8').replace('http://127.0.0.1:11434/v1', `${fake.url}/v1`);
  writeFileSync(join(dir, 'config', 'models.yaml'), models);
  return new Engine({ dataDir: dir, hardware: null, ...extra });
}

/** Every event of a turn, once it is done. */
export function finish(turn: Turn): Promise<EngineEvent[]> {
  return new Promise((resolve) => {
    const events: EngineEvent[] = [];
    turn.subscribe((e) => {
      events.push(e);
      if (e.type === 'done') resolve(events);
    });
  });
}

/** Resolves with the first event of a type. */
export function next(turn: Turn, type: string): Promise<EngineEvent> {
  return new Promise((resolve) => {
    const off = turn.subscribe((e) => {
      if (e.type === type) {
        queueMicrotask(() => off());
        resolve(e);
      }
    });
  });
}

/** The tool names a chat request offered. */
export const offered = (body: any): string[] => (body.tools ?? []).map((t: any) => t.function.name);
