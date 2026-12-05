// Using openbot from your phone or laptop, over Tailscale. When it is switched on in Settings, the engine also listens
// on this PC's Tailscale address and serves the app's pages there, with the API under /api. Only devices on your
// tailnet can reach that address, Tailscale encrypts everything between them, and every API request still needs the
// access key shown in Settings. Nothing listens on your home network or the internet.
import { randomBytes } from 'node:crypto';
import type { Engine } from './engine.ts';
import { interfaceAddresses, isLoopback, isTailscaleIp, tailnetAddresses } from './tailscale.ts';
import { serveWeb, type WebFiles } from './web.ts';

export const KEY_SECRET = 'remote.key';
export const DEFAULT_PORT = 4848;

export interface RemoteStatus {
  enabled: boolean;
  listening: boolean;
  port: number;
  /** Addresses to open on another device, the MagicDNS name first. */
  urls: string[];
  /** Whether this engine has the app's pages to serve. */
  pages: boolean;
  /** Whether an access key is set. */
  hasKey: boolean;
  error: string | null;
}

/** Host names a tailnet device would use: Tailscale and loopback addresses, MagicDNS names. Anything else is refused,
 *  so a website can't point its own name at this PC to get around the browser's same-origin rules. */
export function allowedHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (!h) return false;
  if (h === 'localhost' || isLoopback(h) || isTailscaleIp(h)) return true;
  if (!h.includes('.')) return !h.includes(':');
  return h.endsWith('.ts.net') || h.endsWith('.tailscale.net');
}

export class RemoteControl {
  private server: ReturnType<typeof Bun.serve> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private watchTimer: ReturnType<typeof setInterval> | null = null;
  private applying: Promise<RemoteStatus> | null = null;
  private current: Omit<RemoteStatus, 'hasKey'>;
  private stopped = false;
  private readonly off: () => void;

  constructor(
    private readonly d: {
      engine: Engine;
      /** The API in its remote mode, for requests under /api. */
      api: (req: Request, path: string) => Promise<Response>;
      web: WebFiles | null;
      /** Listen here instead of on the Tailscale address (tests). */
      hostname?: string;
    },
  ) {
    this.current = { enabled: false, listening: false, port: this.port, urls: [], pages: !!d.web, error: null };
    // A new key shuts out every device using the old one, open streams included.
    this.off = d.engine.secrets.onChange((name) => {
      if (name === KEY_SECRET && (this.server || this.current.enabled)) void this.apply();
    });
  }

  get port(): number {
    const p = this.d.engine.store.setting<number | null>('remote.port', null);
    return typeof p === 'number' && Number.isInteger(p) && p >= 0 && p < 65536 ? p : DEFAULT_PORT;
  }

  get key(): string | null {
    return this.d.engine.secrets.get(KEY_SECRET);
  }

  status(): RemoteStatus {
    return { ...this.current, hasKey: !!this.key };
  }

  /** Waits for a start or stop under way. */
  async settled(): Promise<RemoteStatus> {
    await this.applying?.catch(() => {});
    return this.status();
  }

  /** Makes a new access key; devices using the old one must pair again. */
  newKey(): string {
    const key = randomBytes(32).toString('base64url');
    this.d.engine.persistSecret(KEY_SECRET, key);
    return key;
  }

  /** Starts, restarts or stops listening to match the settings. Calls run one after another. */
  apply(): Promise<RemoteStatus> {
    const next = (this.applying ?? Promise.resolve()).catch(() => {}).then(() => this.run());
    this.applying = next;
    return next;
  }

  stop(): void {
    this.stopped = true;
    this.off();
    this.halt();
  }

  private halt(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.watchTimer) clearInterval(this.watchTimer);
    this.retryTimer = this.watchTimer = null;
    this.server?.stop(true);
    this.server = null;
  }

  private async run(): Promise<RemoteStatus> {
    this.halt();
    const enabled = !this.stopped && this.d.engine.store.setting<boolean>('remote.enabled', false) === true;
    const port = this.port;
    this.current = { enabled, listening: false, port, urls: [], pages: !!this.d.web, error: null };
    if (!enabled) return this.status();

    let host = this.d.hostname;
    let dns: string | null = null;
    if (!host) {
      const st = await this.d.engine.tailscale();
      const found = await tailnetAddresses(st);
      host = found.ips.find((ip) => !ip.includes(':'));
      dns = found.dns;
      if (!host) {
        this.current.error = !st.installed && !found.ips.length ? "Tailscale isn't installed on this PC. Install it from tailscale.com and sign in." : st.state === 'NeedsLogin' ? 'Tailscale needs you to sign in on this PC.' : "Tailscale isn't connected on this PC. Open Tailscale and connect.";
        this.retryLater();
        return this.status();
      }
    }
    if (this.stopped) return this.status();
    try {
      this.server = Bun.serve({ hostname: host, port, idleTimeout: 0, fetch: (req, server) => this.handle(req, server.requestIP(req)?.address ?? '') });
    } catch (e) {
      const msg = (e as Error).message || String(e);
      this.current.error = /in use|EADDRINUSE/i.test(msg) ? `Port ${port} is used by another program. Pick another port.` : `openbot couldn't listen on ${host}:${port}: ${msg}`;
      this.retryLater();
      return this.status();
    }
    const p = this.server.port ?? port;
    const where = host.includes(':') ? `[${host}]` : host;
    this.current = { ...this.current, listening: true, port: p, urls: [...(dns ? [`http://${dns}:${p}`] : []), `http://${where}:${p}`] };
    // Tailscale can reconnect with another address (rarely); follow it.
    if (!this.d.hostname) {
      const bound = host;
      this.watchTimer = setInterval(() => {
        const now = interfaceAddresses();
        if (now.length && !now.includes(bound)) void this.apply();
      }, 60_000);
      this.watchTimer.unref?.();
    }
    return this.status();
  }

  private retryLater(): void {
    if (this.retryTimer || this.stopped) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.apply();
    }, 20_000);
    this.retryTimer.unref?.();
  }

  /** One request from a tailnet device: the API under /api, the app's pages for everything else. */
  async handle(req: Request, ip: string): Promise<Response> {
    if (!isTailscaleIp(ip) && !isLoopback(ip)) return new Response('Only devices on your tailnet can use this.', { status: 403 });
    const url = new URL(req.url);
    if (!allowedHost(url.hostname)) return new Response('Open openbot by its Tailscale address or name.', { status: 421 });
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return this.d.api(req, url.pathname.slice(4) || '/');
    if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
    return serveWeb(this.d.web, url.pathname);
  }
}
