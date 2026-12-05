// Updating from GitHub: a git clone moves forward with git, a downloaded copy unpacks GitHub's archive over itself,
// and an installed openbot compares release versions. GitHub is a local bare repository or a faked API here.
import { afterAll, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newer, Updater } from '../src/update.ts';

const base = mkdtempSync(join(tmpdir(), 'openbot-update-test-'));
afterAll(() => rmSync(base, { recursive: true, force: true }));

const sh = (cwd: string, ...args: string[]) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout.trim();
};

/** The smallest folder that counts as openbot's source. */
function sourceTree(dir: string, text = 'one'): void {
  mkdirSync(join(dir, 'scripts'), { recursive: true });
  mkdirSync(join(dir, 'engine', 'src'), { recursive: true });
  writeFileSync(join(dir, 'scripts', 'start.ts'), '// start\n');
  writeFileSync(join(dir, 'engine', 'package.json'), '{}\n');
  writeFileSync(join(dir, 'engine', 'src', 'main.ts'), `// ${text}\n`);
}

test('versions compare by number', () => {
  expect(newer('v0.10.0', '0.9.3')).toBe(true);
  expect(newer('0.1.0', '0.1.0')).toBe(false);
  expect(newer('0.1.0', '0.2.0')).toBe(false);
});

describe('a git clone', () => {
  const remote = join(base, 'remote.git');
  const clone = join(base, 'clone');
  const other = join(base, 'other');
  sh(base, 'init', '--bare', '-b', 'main', remote);
  sh(base, 'clone', '-q', remote, other);
  sourceTree(other);
  sh(other, 'add', '.');
  sh(other, 'commit', '-qm', 'First');
  sh(other, 'push', '-q', 'origin', 'HEAD:main');
  sh(base, 'clone', '-q', remote, clone);
  const u = new Updater({ version: '0.1.0', root: clone, fetch: (() => Promise.reject(new Error('no network'))) as unknown as typeof fetch });

  test('is up to date until GitHub moves on', async () => {
    expect(u.mode).toBe('git');
    expect((await u.check()).available).toBe(false);
    writeFileSync(join(other, 'engine', 'src', 'main.ts'), '// two\n');
    sh(other, 'commit', '-qam', 'Second change');
    writeFileSync(join(other, 'engine', 'src', 'main.ts'), '// three\n');
    sh(other, 'commit', '-qam', 'Third change');
    sh(other, 'push', '-q', 'origin', 'HEAD:main');
    const c = await u.check();
    expect(c).toMatchObject({ mode: 'git', available: true, behind: 2, changes: ['Third change', 'Second change'] });
  });

  test("won't overwrite your own changes", async () => {
    writeFileSync(join(clone, 'scripts', 'start.ts'), '// mine\n');
    await expect(u.apply()).rejects.toThrow('You changed some of openbot');
    sh(clone, 'checkout', '--', 'scripts/start.ts');
  });

  test('moves forward to what GitHub has', async () => {
    await u.apply();
    expect(readFileSync(join(clone, 'engine', 'src', 'main.ts'), 'utf8')).toBe('// three\n');
    expect((await u.check()).available).toBe(false);
  });
});

describe('a downloaded copy', () => {
  test('unpacks the newest archive over itself and remembers it', async () => {
    const copy = join(base, 'copy');
    sourceTree(copy, 'old');
    // Files dated before the newest commit, as a fresh download would be.
    for (const f of ['engine/src/main.ts', 'scripts/start.ts']) utimesSync(join(copy, f), new Date('2026-01-01'), new Date('2026-01-01'));
    const next = join(base, 'openbot-abc123');
    sourceTree(next, 'new');
    const tgz = join(base, 'archive.tar.gz');
    spawnSync('tar', ['-czf', tgz, '-C', base, 'openbot-abc123']);
    const sha = 'abc1234def567890';
    const github = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'https://api.test/repos/gkson-lab/openbot') return Response.json({ default_branch: 'main' });
      if (url === 'https://api.test/repos/gkson-lab/openbot/commits/main') return Response.json({ sha, commit: { committer: { date: '2026-06-01T00:00:00Z' } } });
      if (url === `https://archive.test/gkson-lab/openbot/tar.gz/${sha}`) return new Response(readFileSync(tgz));
      return new Response('not found', { status: 404 });
    }) as typeof fetch;
    const u = new Updater({ version: '0.1.0', root: copy, fetch: github, api: 'https://api.test', archive: 'https://archive.test' });
    expect(u.mode).toBe('download');
    expect((await u.check()).available).toBe(true);
    expect(await u.apply()).toEqual({ mode: 'download', to: 'abc1234' });
    expect(readFileSync(join(copy, 'engine', 'src', 'main.ts'), 'utf8')).toBe('// new\n');
    expect(existsSync(join(copy, '.openbot-commit'))).toBe(true);
    expect((await u.check()).available).toBe(false);
  });
});

describe('an installed openbot', () => {
  test('points to the newer release', async () => {
    const github = (async () => Response.json({ tag_name: 'v0.2.0', html_url: 'https://github.com/gkson-lab/openbot/releases/tag/v0.2.0', name: 'openbot 0.2.0' })) as unknown as typeof fetch;
    const u = new Updater({ version: '0.1.0', root: null, fetch: github, api: 'https://api.test' });
    const c = await u.check();
    expect(c).toMatchObject({ mode: 'installer', available: true, latest: '0.2.0', current: '0.1.0' });
    await expect(u.apply()).rejects.toThrow('installer');
  });

  test('says why when GitHub can’t be reached', async () => {
    const u = new Updater({ version: '0.1.0', root: null, fetch: (async () => new Response('', { status: 503 })) as unknown as typeof fetch, api: 'https://api.test' });
    expect(await u.check()).toMatchObject({ available: false, error: 'GitHub answered 503' });
  });
});
