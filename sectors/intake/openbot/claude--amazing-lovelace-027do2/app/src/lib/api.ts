// Talking to the engine: JSON requests, and server-sent event streams for answers and downloads.
import { engineInfo, webMode } from './tauri.ts';
import type { EngineEvent } from './types.ts';

let base = '';
let token = '';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Finds the engine and waits until it answers. */
export async function connect(signal?: AbortSignal): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    const info = await engineInfo().catch(() => null);
    if (info?.error) throw new Error(info.error);
    if (info?.ready && info.base) {
      base = info.base;
      token = info.token;
      let status = 0;
      try {
        const r = await fetch(`${base}/health`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(4000) });
        if (r.ok) return;
        status = r.status;
      } catch {
        /* not yet */
      }
      // Opened in a browser without the right key: this device has to pair.
      if (status === 401 && webMode) throw new ApiError('This device needs openbot’s access key.', 401);
    }
    if (attempt > 120) throw new Error('The engine did not start. Restart openbot; if it keeps happening, see the log in Settings.');
    await new Promise((r) => setTimeout(r, attempt < 10 ? 250 : 1000));
  }
}

export function connected(): boolean {
  return !!base;
}

export async function api<T = unknown>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const headers: Record<string, string> = { authorization: `Bearer ${token}`, ...((rest.headers as Record<string, string>) ?? {}) };
  if (json !== undefined) headers['content-type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(base + path, { ...rest, headers, body: json !== undefined ? JSON.stringify(json) : rest.body });
  } catch (e) {
    throw new ApiError(`openbot's engine isn't answering (${(e as Error).message}).`, 0);
  }
  const type = res.headers.get('content-type') ?? '';
  const data = type.includes('json') ? await res.json().catch(() => null) : await res.text();
  if (!res.ok) throw new ApiError((data && typeof data === 'object' && 'error' in data ? String(data.error) : String(data)) || `HTTP ${res.status}`, res.status);
  return data as T;
}

/** Reads a server-sent event stream until it ends, calling `on` with each event. */
export async function readEvents(res: Response, on: (e: EngineEvent) => void): Promise<void> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let at;
    while ((at = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, at);
      buf = buf.slice(at + 2);
      for (const line of block.split('\n')) {
        if (!line.startsWith('data: ')) continue;
        try {
          on(JSON.parse(line.slice(6)));
        } catch {
          /* a broken line is skipped */
        }
      }
    }
  }
}

/** POSTs and follows the event stream that comes back. Errors before the stream starts are thrown. */
export async function stream(path: string, json: unknown, on: (e: EngineEvent) => void, signal?: AbortSignal): Promise<void> {
  let res: Response;
  try {
    res = await fetch(base + path, { method: json === undefined ? 'GET' : 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: json === undefined ? undefined : JSON.stringify(json), signal });
  } catch (e) {
    if (signal?.aborted) return;
    throw new ApiError(`openbot's engine isn't answering (${(e as Error).message}).`, 0);
  }
  if (res.status === 204) return;
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new ApiError(data?.error ?? `HTTP ${res.status}`, res.status);
  }
  await readEvents(res, on).catch((e) => {
    if (!signal?.aborted) throw e;
  });
}

/** The engine's own events (connectors, downloads), reconnecting when the stream drops. */
export function engineEvents(on: (e: EngineEvent) => void): () => void {
  const ctl = new AbortController();
  void (async () => {
    while (!ctl.signal.aborted) {
      await stream('/events', undefined, on, ctl.signal).catch(() => {});
      await new Promise((r) => setTimeout(r, 1500));
    }
  })();
  return () => ctl.abort();
}

export const fileUrl = (id: number) => `${base}/files/${id}?token=${encodeURIComponent(token)}`;
