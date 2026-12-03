// Tailscale: a private network between your own devices (a tailnet), encrypted end to end with WireGuard. openbot
// uses it two ways: running models on another PC's Ollama (a desktop with a big graphics card, say), and opening
// openbot from your phone or laptop (see remote.ts). This file reads Tailscale's status from its command-line tool,
// recognizes tailnet addresses, and looks for Ollama on your other devices.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';

export interface TailnetDevice {
  name: string;
  /** The MagicDNS name, like desktop.tail1234.ts.net. */
  dns: string;
  ips: string[];
  os: string;
  online: boolean;
}

export interface TailscaleStatus {
  /** The tailscale tool was found. */
  installed: boolean;
  /** Connected to the tailnet. */
  running: boolean;
  /** Tailscale's own word for its state: Running, NeedsLogin, Stopped, Starting… */
  state: string;
  /** The tailnet's MagicDNS suffix, like tail1234.ts.net. */
  tailnet: string | null;
  self: TailnetDevice | null;
  peers: TailnetDevice[];
  error?: string;
}

export type Exec = (cmd: string, args: string[]) => Promise<{ ok: boolean; out: string; err: string }>;

const run: Exec = (cmd, args) =>
  new Promise((done) =>
    execFile(cmd, args, { timeout: 6000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, out, stderr) => done({ ok: !err, out: String(out ?? ''), err: String(stderr || err?.message || '') })),
  );

/** Where the tailscale tool lives on each system (the Mac app keeps it inside its bundle). */
export function cliCandidates(platform: NodeJS.Platform = process.platform): string[] {
  if (platform === 'darwin') return ['tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale'];
  if (platform === 'win32') return ['tailscale', 'C:\\Program Files\\Tailscale\\tailscale.exe', 'C:\\Program Files (x86)\\Tailscale\\tailscale.exe'];
  return ['tailscale', '/usr/bin/tailscale', '/usr/local/bin/tailscale', '/usr/sbin/tailscale'];
}

/** True for addresses Tailscale hands out: 100.64.0.0/10 and fd7a:115c:a1e0::/48. */
export function isTailscaleIp(ip: string): boolean {
  const v4 = ip.replace(/^::ffff:/i, '');
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(v4);
  if (m) return Number(m[1]) === 100 && Number(m[2]) >= 64 && Number(m[2]) <= 127;
  return /^fd7a:115c:a1e0:/i.test(ip);
}

export function isLoopback(ip: string): boolean {
  return /^(127\.|::1$|::ffff:127\.)/.test(ip);
}

function device(p: Record<string, unknown> | undefined, self: boolean): TailnetDevice {
  return {
    name: String(p?.HostName ?? ''),
    dns: String(p?.DNSName ?? '').replace(/\.$/, ''),
    ips: Array.isArray(p?.TailscaleIPs) ? (p.TailscaleIPs as unknown[]).map(String) : [],
    os: String(p?.OS ?? ''),
    online: self || !!p?.Online,
  };
}

/** Reads the output of `tailscale status --json`. */
export function parseStatus(text: string): Omit<TailscaleStatus, 'installed'> {
  const j = JSON.parse(text) as Record<string, any>;
  const state = String(j?.BackendState ?? 'NoState');
  const peers = Object.values((j?.Peer ?? {}) as Record<string, Record<string, unknown>>)
    .map((p) => device(p, false))
    .sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
  return { running: state === 'Running', state, tailnet: j?.CurrentTailnet?.MagicDNSSuffix ?? j?.MagicDNSSuffix ?? null, self: j?.Self ? device(j.Self, true) : null, peers };
}

/** Asks the tailscale tool how this PC is connected. Never throws: a missing or stopped Tailscale is a status. */
export async function tailscaleStatus(o: { exec?: Exec; platform?: NodeJS.Platform; exists?: (p: string) => boolean } = {}): Promise<TailscaleStatus> {
  const exec = o.exec ?? run;
  const exists = o.exists ?? existsSync;
  let found = false;
  let lastError = '';
  for (const cli of cliCandidates(o.platform)) {
    if (cli.includes('/') || cli.includes('\\')) {
      if (!exists(cli)) continue;
    }
    const r = await exec(cli, ['status', '--json']);
    if (!r.ok && /ENOENT|not found|cannot find|is not recognized/i.test(r.err)) continue;
    found = true;
    if (r.out.trim().startsWith('{')) {
      try {
        return { installed: true, ...parseStatus(r.out) };
      } catch {
        /* not JSON after all */
      }
    }
    lastError = r.err.trim() || r.out.trim();
    break;
  }
  if (!found) return { installed: false, running: false, state: 'missing', tailnet: null, self: null, peers: [] };
  return { installed: true, running: false, state: 'Stopped', tailnet: null, self: null, peers: [], error: lastError.split('\n')[0] || "Tailscale isn't running." };
}

/** This PC's tailnet addresses from its network interfaces, IPv4 first. Works without the tailscale tool. */
export function interfaceAddresses(ifaces: ReturnType<typeof networkInterfaces> = networkInterfaces()): string[] {
  const out = new Set<string>();
  for (const list of Object.values(ifaces)) for (const a of list ?? []) if (isTailscaleIp(a.address)) out.add(a.address);
  return [...out].sort((a, b) => Number(a.includes(':')) - Number(b.includes(':')));
}

/** Where to listen on the tailnet: Tailscale's own answer when it gives one, else the network interfaces. */
export async function tailnetAddresses(status?: TailscaleStatus): Promise<{ ips: string[]; dns: string | null }> {
  const st = status ?? (await tailscaleStatus());
  if (st.running && st.self?.ips.length) return { ips: st.self.ips.filter(isTailscaleIp), dns: st.self.dns || null };
  return { ips: interfaceAddresses(), dns: null };
}

export interface FoundOllama {
  device: TailnetDevice;
  url: string;
  version: string;
  models: number;
}

const urlFor = (ip: string, port: number) => `http://${ip.includes(':') ? `[${ip}]` : ip}:${port}`;

/** Looks for Ollama on each online device of the tailnet. Ollama there must listen beyond its own PC. */
export async function findOllama(devices: TailnetDevice[], f: typeof fetch = fetch, o: { port?: number; timeoutMs?: number } = {}): Promise<FoundOllama[]> {
  const port = o.port ?? 11434;
  const timeout = o.timeoutMs ?? 2000;
  const found = await Promise.all(
    devices
      .filter((d) => d.online && d.ips.length)
      .map(async (d): Promise<FoundOllama | null> => {
        const url = urlFor(d.ips.find((x) => !x.includes(':')) ?? d.ips[0]!, port);
        try {
          const r = await f(`${url}/api/version`, { signal: AbortSignal.timeout(timeout) });
          if (!r.ok) return null;
          const j = (await r.json()) as { version?: unknown };
          if (typeof j?.version !== 'string') return null;
          const tags = (await f(`${url}/api/tags`, { signal: AbortSignal.timeout(timeout) })
            .then((x) => (x.ok ? x.json() : null))
            .catch(() => null)) as { models?: unknown[] } | null;
          return { device: d, url, version: j.version, models: Array.isArray(tags?.models) ? tags.models.length : 0 };
        } catch {
          return null;
        }
      }),
  );
  return found.filter((x): x is FoundOllama => !!x);
}

/** Checks an Ollama address before openbot uses it. */
export async function testOllama(url: string, f: typeof fetch = fetch): Promise<{ ok: true; version: string; models: number } | { ok: false; error: string }> {
  const base = url.replace(/\/+$/, '').replace(/\/v1$/, '');
  try {
    const r = await f(`${base}/api/version`, { signal: AbortSignal.timeout(4000) });
    if (!r.ok) return { ok: false, error: `It answered HTTP ${r.status}, which isn't Ollama.` };
    const j = (await r.json().catch(() => null)) as { version?: unknown } | null;
    if (typeof j?.version !== 'string') return { ok: false, error: "Something answered there, but it isn't Ollama." };
    const tags = (await f(`${base}/api/tags`, { signal: AbortSignal.timeout(4000) })
      .then((x) => (x.ok ? x.json() : null))
      .catch(() => null)) as { models?: unknown[] } | null;
    return { ok: true, version: j.version, models: Array.isArray(tags?.models) ? tags.models.length : 0 };
  } catch (e) {
    const msg = (e as Error).message || String(e);
    return { ok: false, error: /timed? ?out|abort/i.test(msg) ? 'Nothing answered in time. Is that PC on, connected to Tailscale, and is Ollama listening beyond itself (OLLAMA_HOST)?' : `Couldn't reach it: ${msg}` };
  }
}
