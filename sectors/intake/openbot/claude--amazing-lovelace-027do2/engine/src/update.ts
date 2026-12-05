// Updates from GitHub. When the app opens it asks the engine whether a newer openbot is on GitHub; if so, it asks
// the person, and on yes the engine fetches the new source and starts openbot again through its start file, which
// rebuilds the app.
//
// Three ways openbot can be on a PC:
//   - a git clone: updates with `git fetch` and a fast-forward merge, so nothing of yours is overwritten;
//   - a downloaded copy of the source (no .git): updates by downloading the branch's archive from GitHub and
//     unpacking it over the folder (your chats, memory and keys live in your user folder, not here);
//   - an installer: the engine can't replace itself, so the app opens the newest release's page to download.
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

export const REPO = 'gkson-lab/openbot';
/** Written in the source folder: the commit a downloaded copy was updated to. */
const STAMP = '.openbot-commit';
/** Written in the source folder before a restart: tells the start script to reinstall and rebuild. */
export const UPDATED_FLAG = '.openbot-updated';

export type UpdateMode = 'git' | 'download' | 'installer';

export interface UpdateCheck {
  mode: UpdateMode;
  available: boolean;
  /** What runs now: a short commit id, or the version for an installer. */
  current: string;
  latest: string | null;
  /** How many changes behind (git and downloads). */
  behind: number;
  /** The newest changes' first lines, newest first. */
  changes: string[];
  /** Where to read about it, or download it (installers). */
  url: string;
  error?: string;
}

export interface UpdaterOptions {
  version: string;
  fetch?: typeof fetch;
  /** The source folder; found by looking around the engine when not given. */
  root?: string | null;
  /** GitHub's API and archive hosts, for tests. */
  api?: string;
  archive?: string;
}

/** A folder holding openbot's source: the start script and the engine. */
const isSource = (dir: string) => existsSync(join(dir, 'scripts', 'start.ts')) && existsSync(join(dir, 'engine', 'package.json'));

/** Looks up from the engine's own file and from the program running it for openbot's source folder. */
export function findSource(): string | null {
  const starts = [process.env.OPENBOT_SOURCE, dirname(process.execPath), import.meta.dir].filter((s): s is string => !!s && !s.startsWith('/$bunfs') && !s.startsWith('B:'));
  for (const s of starts) {
    let dir = resolve(s);
    for (let i = 0; i < 8; i++) {
      if (isSource(dir)) return dir;
      const up = dirname(dir);
      if (up === dir) break;
      dir = up;
    }
  }
  return null;
}

function git(root: string, args: string[], timeout = 30000): { ok: boolean; out: string; err: string } {
  // No password prompts: a private fork without saved credentials just fails the check.
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', timeout, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, windowsHide: true });
  return { ok: r.status === 0, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() || (r.error?.message ?? '') };
}

/** Compares two versions like 0.2.1 and v0.10.0. */
export function newer(a: string, b: string): boolean {
  const p = (v: string) => v.replace(/^v/, '').split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
  const x = p(a);
  const y = p(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}

/** The newest change time of openbot's own source files, skipping what builds and installs write. */
function sourceTime(root: string): number {
  let m = 0;
  const walk = (p: string) => {
    if (!existsSync(p)) return;
    const s = statSync(p);
    if (!s.isDirectory()) return void (m = Math.max(m, s.mtimeMs));
    for (const name of readdirSync(p)) if (!['node_modules', 'dist', 'target', 'binaries', '.git'].includes(name)) walk(join(p, name));
  };
  for (const p of ['engine/src', 'app/src', 'scripts']) walk(join(root, p));
  return m;
}

export class Updater {
  readonly root: string | null;
  private readonly f: typeof fetch;
  private readonly api: string;
  private readonly archive: string;

  constructor(private readonly o: UpdaterOptions) {
    this.root = o.root === undefined ? findSource() : o.root;
    this.f = o.fetch ?? fetch;
    this.api = o.api ?? 'https://api.github.com';
    this.archive = o.archive ?? 'https://codeload.github.com';
  }

  get mode(): UpdateMode {
    if (!this.root) return 'installer';
    return existsSync(join(this.root, '.git')) && git(this.root, ['--version']).ok ? 'git' : 'download';
  }

  private async github<T>(path: string): Promise<T> {
    const res = await this.f(`${this.api}/repos/${REPO}${path}`, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'openbot-updater' }, signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    return (await res.json()) as T;
  }

  private async defaultBranch(): Promise<string> {
    return (await this.github<{ default_branch: string }>('')).default_branch;
  }

  /** The branch a git clone follows: its upstream, or GitHub's default branch on origin. */
  private async upstream(root: string): Promise<string> {
    const u = git(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
    if (u.ok && u.out) return u.out;
    return `origin/${await this.defaultBranch()}`;
  }

  async check(): Promise<UpdateCheck> {
    const mode = this.mode;
    const releases = `https://github.com/${REPO}/releases`;
    try {
      if (mode === 'installer') {
        const r = await this.github<{ tag_name: string; html_url: string; name?: string }>('/releases/latest');
        return { mode, available: newer(r.tag_name, this.o.version), current: this.o.version, latest: r.tag_name.replace(/^v/, ''), behind: 0, changes: r.name ? [r.name] : [], url: r.html_url };
      }
      const root = this.root!;
      if (mode === 'git') {
        const current = git(root, ['rev-parse', '--short', 'HEAD']).out;
        const up = await this.upstream(root);
        const [remote, branch] = [up.slice(0, up.indexOf('/')), up.slice(up.indexOf('/') + 1)];
        const fetched = git(root, ['fetch', '--quiet', remote, branch], 60000);
        if (!fetched.ok) throw new Error(`git couldn't reach GitHub: ${fetched.err.split('\n')[0]}`);
        const behind = Number(git(root, ['rev-list', '--count', `HEAD..${up}`]).out) || 0;
        const changes = behind ? git(root, ['log', '--format=%s', '-n', '8', `HEAD..${up}`]).out.split('\n').filter(Boolean) : [];
        const latest = git(root, ['rev-parse', '--short', up]).out;
        return { mode, available: behind > 0, current, latest, behind, changes, url: `https://github.com/${REPO}/commits/${branch}` };
      }
      // A downloaded copy: compare with the commit it was last updated to, or, the first time, with its files' dates.
      const branch = await this.defaultBranch();
      const head = await this.github<{ sha: string; commit: { committer: { date: string } } }>(`/commits/${encodeURIComponent(branch)}`);
      const stamp = existsSync(join(root, STAMP)) ? readFileSync(join(root, STAMP), 'utf8').trim() : null;
      let behind = 0;
      let changes: string[] = [];
      if (stamp && stamp !== head.sha) {
        const cmp = await this.github<{ ahead_by: number; commits: { commit: { message: string } }[] }>(`/compare/${stamp}...${head.sha}`).catch(() => null);
        behind = cmp?.ahead_by ?? 1;
        changes = (cmp?.commits ?? []).map((c) => c.commit.message.split('\n')[0]!).reverse().slice(0, 8);
      } else if (!stamp && Date.parse(head.commit.committer.date) > sourceTime(root) + 60_000) behind = 1;
      return { mode, available: behind > 0, current: stamp?.slice(0, 7) ?? 'unknown', latest: head.sha.slice(0, 7), behind, changes, url: `https://github.com/${REPO}/commits/${branch}` };
    } catch (e) {
      return { mode, available: false, current: this.o.version, latest: null, behind: 0, changes: [], url: releases, error: (e as Error).message };
    }
  }

  /** Fetches the new source. Throws, in plain words, when it can't, and leaves the folder as it was. */
  async apply(): Promise<{ mode: UpdateMode; to: string }> {
    const mode = this.mode;
    if (mode === 'installer') throw new Error('This openbot was installed with an installer. Download the new one from the releases page.');
    const root = this.root!;
    if (mode === 'git') {
      // Only openbot's tracked files matter; ignore untracked ones (builds, logs).
      const dirty = git(root, ['status', '--porcelain', '--untracked-files=no']).out;
      if (dirty) throw new Error('You changed some of openbot’s files, so the update would overwrite them. Commit or undo your changes (git status lists them), then update again.');
      const up = await this.upstream(root);
      const [remote, branch] = [up.slice(0, up.indexOf('/')), up.slice(up.indexOf('/') + 1)];
      const fetched = git(root, ['fetch', '--quiet', remote, branch], 120000);
      if (!fetched.ok) throw new Error(`git couldn't reach GitHub: ${fetched.err.split('\n')[0]}`);
      const merged = git(root, ['merge', '--ff-only', up], 60000);
      if (!merged.ok) throw new Error(`Your copy has changes GitHub doesn't, so it can't simply move forward. ${merged.err.split('\n')[0]}`);
      return { mode, to: git(root, ['rev-parse', '--short', 'HEAD']).out };
    }
    const branch = await this.defaultBranch();
    const head = await this.github<{ sha: string }>(`/commits/${encodeURIComponent(branch)}`);
    const res = await this.f(`${this.archive}/${REPO}/tar.gz/${head.sha}`, { headers: { 'user-agent': 'openbot-updater' }, signal: AbortSignal.timeout(300000) });
    if (!res.ok) throw new Error(`Downloading the update failed (GitHub answered ${res.status}).`);
    const tmp = mkdtempSync(join(tmpdir(), 'openbot-update-'));
    try {
      const file = join(tmp, 'openbot.tar.gz');
      writeFileSync(file, new Uint8Array(await res.arrayBuffer()));
      const out = join(tmp, 'src');
      mkdirSync(out, { recursive: true });
      // tar ships with Windows 10 and later, macOS and Linux, and reads .tar.gz everywhere.
      const t = spawnSync('tar', ['-xzf', file, '-C', out, '--strip-components=1'], { encoding: 'utf8', windowsHide: true });
      if (t.status !== 0 || !isSource(out)) throw new Error(`Unpacking the update failed. ${(t.stderr ?? '').split('\n')[0]}`);
      cpSync(out, root, { recursive: true, force: true });
      writeFileSync(join(root, STAMP), `${head.sha}\n`);
      return { mode, to: head.sha.slice(0, 7) };
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }

  /**
   * Starts openbot again through its start file, in a window of its own so the rebuild can be watched. The app quits
   * right after; the start script waits for it, reinstalls packages, rebuilds and opens the new app.
   */
  restart(): void {
    const root = this.root;
    if (!root) throw new Error('There is no source folder to start openbot from.');
    writeFileSync(join(root, UPDATED_FLAG), new Date().toISOString());
    const go = (cmd: string, args: string[], verbatim = false) => {
      const p = spawn(cmd, args, { cwd: root, detached: true, stdio: 'ignore', windowsHide: false, windowsVerbatimArguments: verbatim });
      p.on('error', () => {});
      p.unref();
    };
    // `start` opens a new console window; its first quoted argument is the window's title.
    if (process.platform === 'win32') return go('cmd.exe', ['/d', '/s', '/c', `"start "openbot" /D "${root}" start.bat"`], true);
    if (process.platform === 'darwin') return go('open', ['-a', 'Terminal', join(root, 'start.command')]);
    const script = join(root, 'start.sh');
    for (const [term, ...args] of [
      ['x-terminal-emulator', '-e', script],
      ['gnome-terminal', '--', script],
      ['konsole', '-e', script],
      ['xfce4-terminal', '-x', script],
      ['xterm', '-e', script],
    ] as string[][]) {
      if (spawnSync('sh', ['-c', `command -v ${term}`], { stdio: 'ignore' }).status === 0) return go(term!, args);
    }
    // No terminal found: rebuild out of sight, writing what happens to a log in the source folder.
    go('sh', ['-c', `"${script}" > "${join(root, 'update.log')}" 2>&1`]);
  }
}
