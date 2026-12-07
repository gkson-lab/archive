// The app's own pages, for opening openbot in a browser on your other devices (see remote.ts). The desktop build packs
// them into the engine as one file, web.pack (a JSON object of path to base64); during development they come from
// app/dist, or from the folder given with --web. Files are served from memory, so no request can reach the disk.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';

/** '/index.html' -> its bytes. */
export type WebFiles = Map<string, Uint8Array<ArrayBuffer>>;

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json',
};

/** The pages may load only themselves; the engine's API is on the same address. */
export const WEB_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https://o4512556870402048.ingest.us.sentry.io; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

function walk(dir: string, root: string, out: WebFiles): void {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name);
    if (e.isDirectory()) walk(full, root, out);
    else if (e.isFile()) out.set(`/${relative(root, full).split(sep).join('/')}`, new Uint8Array(readFileSync(full)));
  }
}

/** Reads a built app folder (one with index.html) into memory. */
export function readWebDir(dir: string): WebFiles {
  const out: WebFiles = new Map();
  walk(dir, dir, out);
  return out;
}

/** One file holding a whole folder, for packing into the engine binary. */
export function pack(dir: string): string {
  const out: Record<string, string> = {};
  for (const [k, v] of readWebDir(dir)) out[k] = Buffer.from(v).toString('base64');
  return JSON.stringify(out);
}

export function unpack(text: string): WebFiles {
  const j = JSON.parse(text) as Record<string, string>;
  return new Map(Object.entries(j).map(([k, v]) => [k, new Uint8Array(Buffer.from(v, 'base64'))]));
}

/** The app's pages: packed into this binary, else the folder given, else app/dist next to the engine's source. */
export async function loadWeb(dir?: string): Promise<WebFiles | null> {
  const packed = (Bun.embeddedFiles as readonly (Blob & { name?: string })[]).find((f) => f.name?.endsWith('web.pack'));
  if (packed) return unpack(await packed.text());
  for (const d of [dir, join(import.meta.dir, '..', '..', 'app', 'dist')]) if (d && existsSync(join(d, 'index.html'))) return readWebDir(d);
  return null;
}

const headers = (type: string, cache: string): Record<string, string> => ({
  'content-type': type,
  'cache-control': cache,
  'content-security-policy': WEB_CSP,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
});

/** Answers a page request. Paths without a file extension get index.html, so the app's own navigation works. */
export function serveWeb(files: WebFiles | null, pathname: string): Response {
  if (!files) {
    return new Response(
      '<!doctype html><meta charset="utf-8"><title>openbot</title><body style="font:16px system-ui;background:#0b0c10;color:#eceae4;display:grid;place-items:center;height:100vh;margin:0"><p style="max-width:28rem;text-align:center">This openbot engine was built without its app pages. Build the app (npm run build in app/) and start the engine again.</p>',
      { status: 503, headers: headers('text/html; charset=utf-8', 'no-store') },
    );
  }
  let path: string;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    return new Response('Bad path', { status: 400 });
  }
  if (path === '/' || path === '') path = '/index.html';
  const file = files.get(path);
  if (file) {
    const ext = extname(path).toLowerCase();
    // Vite names built files after their content, so they never change; index.html must always be fresh.
    const cache = path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
    return new Response(file, { headers: headers(TYPES[ext] ?? 'application/octet-stream', cache) });
  }
  const index = files.get('/index.html');
  if (!extname(path) && index) return new Response(index, { headers: headers(TYPES['.html']!, 'no-cache') });
  return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff' } });
}
