// One-click start from the source code, run by start.bat (Windows), start.command (Mac) and start.sh (Linux). It opens
// the openbot desktop app, in its own window.
//
//   1. Installs the engine's and the app's packages the first time, and again when they change.
//   2. Builds the desktop app when it's missing or older than its source: the app's pages, the engine beside it, and
//      the window around them (Rust). The first build takes several minutes; later starts skip it.
//   3. Starts Ollama if it's installed but not running, or says where to get it.
//   4. Opens openbot.
//
// After openbot updated itself from GitHub (engine/src/update.ts), it starts this script again and quits. A flag
// file says so: the script waits a moment for the old window to close, then reinstalls and rebuilds everything.
//
// The installers (Releases on GitHub) need none of this.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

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

// The engine is compiled with Bun 1.3 or newer.
if (Bun.semver.order(Bun.version, '1.3.0') < 0) {
  say(`Bun ${Bun.version} is too old for openbot. Updating it...`);
  run(['upgrade'], root, 'Updating Bun');
  const again = spawnSync(bun, [import.meta.path, ...process.argv.slice(2)], { stdio: 'inherit' });
  process.exit(again.status ?? 1);
}

// Just updated: let the old app finish quitting (on Windows its files stay locked until then), and redo every step.
const updatedFlag = join(root, '.openbot-updated');
const justUpdated = existsSync(updatedFlag);
if (justUpdated) {
  say('openbot was updated. Rebuilding it; this takes a few minutes.');
  rmSync(updatedFlag, { force: true });
  await Bun.sleep(2500);
  for (const dir of [engineDir, appDir]) rmSync(join(dir, 'node_modules', '.openbot-installed'), { force: true });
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

/* ---------- the desktop app ---------- */

const tauriDir = join(appDir, 'src-tauri');
const exe = process.platform === 'win32' ? '.exe' : '';
const app = join(tauriDir, 'target', 'release', `openbot${exe}`);

/** Cargo, Rust's build tool: on the PATH, or where rustup puts it. */
function cargo(): string | null {
  return Bun.which('cargo') ?? [join(homedir(), '.cargo', 'bin', `cargo${exe}`)].find((p) => existsSync(p)) ?? null;
}

/** Installs Rust with rustup, after asking. */
async function installRust(): Promise<string | null> {
  say('Building the desktop app needs Rust, which isn\'t installed. It installs to your user folder with rustup (https://rustup.rs).');
  if (process.platform === 'win32') say('On Windows, rustup also offers to install the Visual Studio C++ build tools Rust needs. Say yes to that.');
  const answer = prompt('openbot: Install Rust now? [y/N]')?.trim().toLowerCase();
  if (answer !== 'y' && answer !== 'yes') return null;
  if (process.platform === 'win32') {
    const setup = join(process.env.TEMP ?? homedir(), 'rustup-init.exe');
    const res = await fetch('https://win.rustup.rs/x86_64');
    if (!res.ok) return null;
    await Bun.write(setup, res);
    spawnSync(setup, ['-y', '--profile', 'minimal'], { stdio: 'inherit' });
  } else {
    spawnSync('sh', ['-c', "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal"], { stdio: 'inherit' });
  }
  return cargo();
}

/** On Linux the window needs WebKitGTK and a few libraries, from the system's package manager. */
function linuxLibrariesMissing(): boolean {
  if (process.platform !== 'linux') return false;
  const r = spawnSync('pkg-config', ['--exists', 'webkit2gtk-4.1', 'javascriptcoregtk-4.1', 'libsoup-3.0', 'librsvg-2.0'], { stdio: 'ignore' });
  return r.status !== 0;
}

const sources = Math.max(
  ...['src', 'public', 'index.html', 'vite.config.ts', 'package.json'].map((p) => newest(join(appDir, p))),
  ...['src', 'Cargo.toml', 'Cargo.lock', 'tauri.conf.json', 'capabilities', 'icons', 'build.rs'].map((p) => newest(join(tauriDir, p))),
  newest(join(engineDir, 'src')),
  newest(join(engineDir, 'package.json')),
);
const built = newest(app);
if (!built || sources > built || justUpdated) {
  say(built ? 'openbot changed; rebuilding the desktop app...' : 'building the desktop app. The first time takes several minutes; later starts are quick.');
  if (linuxLibrariesMissing()) {
    say('The desktop app needs some system libraries first. Install them, then start openbot again:');
    console.log('\n  sudo apt install libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev build-essential pkg-config\n');
    say('(Fedora: sudo dnf install webkit2gtk4.1-devel librsvg2-devel openssl-devel; Arch: sudo pacman -S webkit2gtk-4.1 librsvg base-devel)');
    process.exit(1);
  }
  const rust = cargo() ?? (await installRust());
  if (!rust) {
    say('Rust is needed to build openbot from source. Or install openbot instead: https://github.com/gkson-lab/openbot/releases');
    process.exit(1);
  }
  // --bun runs the build tools on Bun, so Node doesn't have to be installed.
  run(['--bun', 'run', 'build:web'], appDir, 'Building the app pages');
  run(['scripts/sidecar.ts'], engineDir, 'Building the engine');
  // Cargo builds the window and packs the pages into it (custom-protocol), with the engine copied beside it.
  const r = spawnSync(rust, ['build', '--release', '--features', 'tauri/custom-protocol'], { cwd: tauriDir, stdio: 'inherit' });
  if (r.status !== 0 || !existsSync(app)) {
    console.error("\nopenbot: Building the desktop app didn't work. The reason is above; fix it and start openbot again.");
    process.exit(1);
  }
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

say('opening openbot.');
const child = spawn(app, process.argv.slice(2), { cwd: dirname(app), stdio: 'ignore', detached: true, windowsHide: false });
child.on('error', (e) => {
  console.error(`openbot: couldn't open the app: ${e.message}`);
  process.exit(1);
});
child.unref();
