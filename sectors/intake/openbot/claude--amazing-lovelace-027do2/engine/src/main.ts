// Starts the engine. The desktop app runs it as a sidecar:
//
//   OPENBOT_TOKEN=<random> openbot-engine --port 0
//
// and talks to it over http://127.0.0.1:<port> with that token. The token comes in the environment because any
// account on the PC can read a program's arguments (--token works too, for development). The engine prints one line
// when it is ready:
//
//   OPENBOT {"ready":true,"port":51234,"version":"0.1.0"}
//
// Keys arrive on standard input, one JSON line each ({"secret":"openai","value":"sk-..."}). When the engine needs the
// app to keep a secret in the OS keychain (a connector's sign-in), it prints OPENBOT {"store":{"secret":...,"value":...}}.
// Run on its own for development: bun src/main.ts --port 8787 --token dev (keys then come from OPENAI_API_KEY and the like).
//
// Remote access over Tailscale (Settings) serves the app's pages to your other devices. The desktop build packs them
// into this binary; during development they come from app/dist, or from the folder given with --web.
//
// With --open there is no desktop app: the engine serves the app's pages itself on http://127.0.0.1:<port> (4747 by
// default), keeps keys in the OS keychain on its own and opens the browser. The start scripts (start.bat,
// start.command, start.sh) run it this way.
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { Engine, VERSION } from './engine.ts';
import { Secrets } from './secrets.ts';
import { serve } from './server.ts';
import { loadWeb } from './web.ts';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0) return process.argv[i + 1];
  return process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
}

export function defaultDataDir(): string {
  if (process.platform === 'win32') return join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'openbot');
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'openbot');
  return join(process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share'), 'openbot');
}

const say = (o: object) => process.stdout.write(`OPENBOT ${JSON.stringify(o)}\n`);

function openBrowser(url: string): void {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try {
    spawn(cmd, args as string[], { stdio: 'ignore', detached: true, windowsHide: true }).on('error', () => console.error(`Open ${url} in your browser.`)).unref();
  } catch {
    console.error(`Open ${url} in your browser.`);
  }
}

/** Keys in the OS keychain (Keychain, Credential Manager, the Secret Service), when no desktop app keeps them. */
const keychain = {
  service: 'openbot',
  async names(): Promise<string[]> {
    try {
      const raw = await Bun.secrets.get({ service: this.service, name: 'index' });
      const list = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(list) ? list.filter((n): n is string => typeof n === 'string') : [];
    } catch {
      return [];
    }
  },
  async load(into: Secrets): Promise<void> {
    for (const name of await this.names()) {
      const value = await Bun.secrets.get({ service: this.service, name }).catch(() => null);
      if (value) into.set(name, value);
    }
  },
  async save(name: string, value: string | null): Promise<void> {
    try {
      if (value) await Bun.secrets.set({ service: this.service, name, value });
      else await Bun.secrets.delete({ service: this.service, name });
      const names = new Set(await this.names());
      if (value) names.add(name);
      else names.delete(name);
      await Bun.secrets.set({ service: this.service, name: 'index', value: JSON.stringify([...names]) });
    } catch (e) {
      console.error(`The key couldn't be kept in the system keychain, so it lasts until openbot stops: ${(e as Error).message}`);
    }
  },
};

const browser = process.argv.includes('--open');
const dataDir = arg('data') ?? defaultDataDir();
mkdirSync(join(dataDir, 'config'), { recursive: true });
const port = Number(arg('port') ?? (browser ? 4747 : 0));
const given = arg('token') ?? process.env.OPENBOT_TOKEN;
const token = given ?? randomBytes(24).toString('base64url');
// The programs the engine starts (system tools, connectors, the shell tool) don't get it. This holds for
// node:child_process, which the engine uses throughout; Bun.spawn would still pass the original environment.
delete process.env.OPENBOT_TOKEN;

const secrets = Secrets.fromEnv();
if (browser) await keychain.load(secrets);
const engine = new Engine({ dataDir, secrets, persist: browser ? (name, value) => void keychain.save(name, value) : (name, value) => say({ store: { secret: name, value } }) });
const web = await loadWeb(arg('web'));
let server: ReturnType<typeof serve>;
try {
  server = serve(engine, { port, token, web, pages: browser });
} catch (e) {
  if (browser && /in use|EADDRINUSE/i.test(String((e as Error).message))) {
    console.error(`Port ${port} is taken: openbot may already be running. Open http://127.0.0.1:${port}, or start it with --port <another>.`);
    process.exit(1);
  }
  throw e;
}
engine.port = server.port ?? port;

// Keys from the app. When the app goes away its end of the pipe closes, and the engine goes with it.
if (!process.stdin.isTTY) {
  const lines = createInterface({ input: process.stdin });
  lines.on('line', (line) => {
    if (line.trim()) secrets.applyLine(line);
  });
  lines.on('close', () => {
    if (process.env.OPENBOT_KEEP_ALIVE !== '1') void shutdown();
  });
}

let closing = false;
async function shutdown(): Promise<void> {
  if (closing) return;
  closing = true;
  await server.stop(true);
  await engine.close().catch(() => {});
  process.exit(0);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());

await engine.start();
say({ ready: true, port: engine.port, version: VERSION });
if (browser) {
  // The page takes the key from the address (#key=...), keeps it and removes it from the address bar.
  const url = `http://127.0.0.1:${engine.port}/#key=${token}`;
  if (!web) console.error('The app pages are missing: build them first (npm run build in app/).');
  console.error(`openbot is running at http://127.0.0.1:${engine.port}. Close this window to stop it.`);
  if (process.env.OPENBOT_NO_BROWSER !== '1') openBrowser(url);
}
// Listen on the tailnet too, when remote access is on. The access key may still be on its way from the keychain;
// requests are refused until it arrives.
void engine.remote?.apply().then((r) => r.listening && console.error(`openbot on your tailnet: ${r.urls.join(' or ')}`));
if (!given && !browser) console.error(`openbot engine on http://127.0.0.1:${engine.port} (token ${token})`);
