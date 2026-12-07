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
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Engine, VERSION } from './engine.ts';
import { Secrets } from './secrets.ts';
import { flush, log, report, setCrashReports, startSentry } from './sentry.ts';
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

startSentry({ version: VERSION });
process.on('uncaughtException', (e) => report(e, 'uncaught'));
process.on('unhandledRejection', (e) => report(e, 'unhandled-rejection'));

const say = (o: object) => process.stdout.write(`OPENBOT ${JSON.stringify(o)}\n`);

const dataDir = arg('data') ?? defaultDataDir();
mkdirSync(join(dataDir, 'config'), { recursive: true });
const port = Number(arg('port') ?? 0);
const given = arg('token') ?? process.env.OPENBOT_TOKEN;
const token = given ?? randomBytes(24).toString('base64url');
// The programs the engine starts (system tools, connectors, the shell tool) don't get it. This holds for
// node:child_process, which the engine uses throughout; Bun.spawn would still pass the original environment.
delete process.env.OPENBOT_TOKEN;

const secrets = Secrets.fromEnv();
const engine = new Engine({ dataDir, secrets, persist: (name, value) => say({ store: { secret: name, value } }) });
const web = await loadWeb(arg('web'));
const server = serve(engine, { port, token, web });
engine.port = server.port ?? port;
setCrashReports(engine.store.setting<boolean>('crash.reports', true) !== false);
log.info('engine started', { platform: process.platform, version: VERSION });

// Keys from the app. When the app goes away its end of the pipe closes, and the engine goes with it.
if (!process.stdin.isTTY) {
  const lines = createInterface({ input: process.stdin });
  lines.on('line', (line) => {
    if (line.trim()) secrets.applyLine(line);
  });
  lines.on('close', () => {
    void shutdown();
  });
}

let closing = false;
async function shutdown(): Promise<void> {
  if (closing) return;
  closing = true;
  await server.stop(true);
  await engine.close().catch(() => {});
  await flush().catch(() => {});
  process.exit(0);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());

await engine.start();
say({ ready: true, port: engine.port, version: VERSION });
// Listen on the tailnet too, when remote access is on. The access key may still be on its way from the keychain;
// requests are refused until it arrives.
void engine.remote?.apply().then((r) => r.listening && console.error(`openbot on your tailnet: ${r.urls.join(' or ')}`));
if (!given) console.error(`openbot engine on http://127.0.0.1:${engine.port} (token ${token})`);
