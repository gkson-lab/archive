// Builds the engine into one executable for the desktop app to run as its sidecar. Tauri looks for it as
// app/src-tauri/binaries/openbot-engine-<target triple>, so the name carries the platform it was built for.
//
//   bun scripts/sidecar.ts            for this computer
//   bun scripts/sidecar.ts --target bun-windows-x64   to cross-compile (see `bun build --help` for targets)
//
// Run by `tauri build` (its beforeBuildCommand), it builds for the platform Tauri is building for.
//
// Build the app first (npm run build in app/): its pages are packed into the binary as one file, web.pack, so remote
// access over Tailscale can serve them to your other devices.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { $ } from 'bun';
import { pack } from '../src/web.ts';

const TRIPLES: Record<string, string> = {
  'bun-windows-x64': 'x86_64-pc-windows-msvc',
  'bun-linux-x64': 'x86_64-unknown-linux-gnu',
  'bun-linux-arm64': 'aarch64-unknown-linux-gnu',
  'bun-darwin-x64': 'x86_64-apple-darwin',
  'bun-darwin-arm64': 'aarch64-apple-darwin',
};

function hostTarget(): string {
  const os = process.platform === 'win32' ? 'windows' : process.platform;
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  return `bun-${os}-${arch}`;
}

/** The bun target for the platform `tauri build` is building for (it tells its build command in TAURI_ENV_TARGET_TRIPLE). */
function tauriTarget(): string | undefined {
  const triple = process.env.TAURI_ENV_TARGET_TRIPLE;
  return triple ? Object.entries(TRIPLES).find(([, t]) => t === triple)?.[0] : undefined;
}

const i = process.argv.indexOf('--target');
const target = i > 0 ? process.argv[i + 1]! : (tauriTarget() ?? hostTarget());
const triple = TRIPLES[target];
if (!triple) throw new Error(`Unknown target ${target}. Known: ${Object.keys(TRIPLES).join(', ')}`);

const root = join(import.meta.dir, '..');
const outDir = join(root, '..', 'app', 'src-tauri', 'binaries');
mkdirSync(outDir, { recursive: true });
const out = join(outDir, `openbot-engine-${triple}${target.includes('windows') ? '.exe' : ''}`);
const dist = join(root, '..', 'app', 'dist');
const extra: string[] = [];
let tmp: string | null = null;
if (existsSync(join(dist, 'index.html'))) {
  tmp = mkdtempSync(join(tmpdir(), 'openbot-web-'));
  writeFileSync(join(tmp, 'web.pack'), pack(dist));
  extra.push(join(tmp, 'web.pack'), '--loader', '.pack:file', '--asset-naming', '[name].[ext]');
} else {
  console.warn(`No app build in ${dist}, so remote access will have no pages to serve. Run npm run build in app/ first.`);
}
try {
  await $`bun build ${join(root, 'src', 'main.ts')} ${extra} --compile --minify --target ${target} --outfile ${out}`;
} finally {
  if (tmp) rmSync(tmp, { recursive: true, force: true });
}
console.log(`Built ${out}${tmp ? ' with the app pages' : ''}`);
