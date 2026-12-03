// One-click start, run by start.bat (Windows), start.command (Mac) and start.sh (Linux).
//
//   1. Installs the engine's and the app's packages the first time, and again when they change. Bun is all it needs.
//   2. Builds the app's pages when they're missing or older than their source.
//   3. Starts Ollama if it's installed but not running, or says where to get it.
//   4. Starts openbot and opens it in the browser at http://127.0.0.1:4747.
//
// Arguments go on to the engine, for example `./start.sh --port 4800`.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dir, '..');
const engineDir = join(root, 'engine');
const appDir = join(root, 'app');
const bun = process.execPath;

const say = (text: string) => console.log(`openbot: ${text}`);

function run(args: string[], cwd: string, what: string): void {
  const r = spawnSync(bun, args, { cwd, stdio: 'inherit' });
  if (r.status !== 0) {
    console.error(`\nopenbot: ${what} didn't work. The reason is above; fix it and start openbot again.`);
    process.exit(1);
  }
}

/** The newest change time under a path: a file, or a folder and everything in it. */
function newest(path: string): number {
  if (!existsSync(path)) return 0;
  const s = statSync(path);
  if (!s.isDirectory()) return s.mtimeMs;
  let m = s.mtimeMs;
  for (const name of readdirSync(path)) m = Math.max(m, newest(join(path, name)));
  return m;
}

// Bun 1.3 brought the keychain access (Bun.secrets) that browser mode keeps keys with.
if (Bun.semver.order(Bun.version, '1.3.0') < 0) {
  say(`Bun ${Bun.version} is too old for openbot. Updating it...`);
  run(['upgrade'], root, 'Updating Bun');
  const again = spawnSync(bun, [import.meta.path, ...process.argv.slice(2)], { stdio: 'inherit' });
  process.exit(again.status ?? 1);
}

/** Installs a folder's packages when they're missing or its package.json or lockfile changed since. */
function packages(dir: string, label: string, args: string[]): void {
  const stamp = join(dir, 'node_modules', '.openbot-installed');
  const changed = Math.max(newest(join(dir, 'package.json')), newest(join(dir, 'bun.lock')), newest(join(dir, 'package-lock.json')));
  if (existsSync(stamp) && statSync(stamp).mtimeMs >= changed) return;
  say(`installing ${label} packages (only the first time, and after updates)...`);
  run(['install', ...args], dir, `Installing ${label} packages`);
  writeFileSync(stamp, '');
}

packages(engineDir, "the engine's", []);
// The app keeps an npm lockfile; --no-save reads it without writing a second one.
packages(appDir, "the app's", ['--no-save']);

const sources = ['src', 'public', 'index.html', 'vite.config.ts', 'package.json'].map((p) => newest(join(appDir, p)));
const built = newest(join(appDir, 'dist', 'index.html'));
if (!built || Math.max(...sources) > built) {
  say(built ? 'the app changed; rebuilding its pages...' : 'building the app pages (only the first time)...');
  // --bun runs the build tools on Bun, so Node doesn't have to be installed.
  run(['--bun', 'run', 'build:web'], appDir, 'Building the app pages');
}

/* ---------- Ollama ---------- */

function ollamaBase(): string {
  const h = process.env.OLLAMA_HOST?.trim();
  if (!h) return 'http://127.0.0.1:11434';
  const withScheme = /^https?:\/\//.test(h) ? h : `http://${h}`;
  return withScheme.replace(/\/+$/, '').replace('://0.0.0.0', '://127.0.0.1');
}

async function ollamaUp(): Promise<boolean> {
  try {
    const r = await fetch(`${ollamaBase()}/api/version`, { signal: AbortSignal.timeout(1500) });
    return r.ok;
  } catch {
    return false;
  }
}

function detached(cmd: string, args: string[]): boolean {
  try {
    const p = spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true });
    p.on('error', () => {});
    p.unref();
    return true;
  } catch {
    return false;
  }
}

/** Starts an installed Ollama the way its installer means it to run. False when it isn't installed. */
function startOllama(): boolean | 'service' {
  if (process.platform === 'darwin' && existsSync('/Applications/Ollama.app')) return detached('open', ['-a', 'Ollama']);
  if (process.platform === 'win32') {
    const dir = join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'Programs', 'Ollama');
    if (existsSync(join(dir, 'ollama app.exe'))) return detached(join(dir, 'ollama app.exe'), []);
    if (existsSync(join(dir, 'ollama.exe'))) return detached(join(dir, 'ollama.exe'), ['serve']);
  }
  // Linux's installer sets up a system service, which needs the owner's password to start.
  if (process.platform === 'linux' && spawnSync('systemctl', ['cat', 'ollama.service'], { stdio: 'ignore' }).status === 0) return 'service';
  const bin = Bun.which('ollama');
  return bin ? detached(bin, ['serve']) : false;
}

if (!(await ollamaUp())) {
  const started = startOllama();
  if (started === 'service') {
    say("Ollama is installed but not running. Start it with:  sudo systemctl start ollama");
  } else if (started) {
    say('starting Ollama...');
    let up = false;
    for (let i = 0; i < 30 && !up; i++) {
      await Bun.sleep(500);
      up = await ollamaUp();
    }
    if (!up) say("Ollama hasn't answered yet. openbot opens anyway and connects once it's up.");
  } else {
    say("Ollama isn't installed. Local models need it: https://ollama.com/download");
    say('(Skip this if your models run on another PC, or you only use cloud models.)');
  }
}

/* ---------- openbot ---------- */

// Browser mode: the engine serves the app's pages itself and opens them. It runs until this window closes.
if (!process.argv.includes('--open')) process.argv.push('--open');
// With no desktop app on the other end of standard input, the engine shouldn't stop when that input closes.
process.env.OPENBOT_KEEP_ALIVE = '1';
await import('../engine/src/main.ts');
