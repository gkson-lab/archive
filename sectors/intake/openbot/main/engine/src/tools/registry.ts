// The connector catalog: searches the official MCP registry (registry.modelcontextprotocol.io) and turns each server
// it lists into a connector you can add. openbot hasn't checked these servers, and says so.
import type { ConnectorConfig } from './mcp.ts';

const REGISTRY = 'https://registry.modelcontextprotocol.io';

export interface CatalogEntry {
  /** The registry's name for the server, e.g. io.github.someone/weather. */
  name: string;
  title: string;
  description: string;
  version: string;
  website?: string;
  repository?: string;
  /** Ready to pass to Connectors.add once the person has filled in what it asks for. */
  connector: Omit<ConnectorConfig, 'enabled' | 'folders'>;
  /** Settings it asks for: environment variables or headers, and whether each is a secret. */
  asks: { name: string; description: string; secret: boolean; required: boolean; where: 'env' | 'header' }[];
}

const idFrom = (name: string) =>
  (name.split('/').pop() ?? name)
    .toLowerCase()
    .replace(/^(mcp-server-|server-|mcp-)/, '')
    .replace(/(-mcp-server|-mcp|-server)$/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/^(\d)/, 'm$1')
    .slice(0, 40) || 'connector';

/** One registry entry as a connector. Entries the app can't run (unknown package types) give null. */
export function toEntry(item: any): CatalogEntry | null {
  const s = item?.server ?? item;
  if (!s?.name) return null;
  const id = idFrom(String(s.name));
  const title = String(s.title ?? s.name.split('/').pop() ?? s.name);
  const base = { id, name: title.slice(0, 60), category: 'registry', about: String(s.description ?? '').slice(0, 600), source: 'registry' as const, auth: 'none' as const, args: [] as string[], env: {} as Record<string, string>, headers: {} as Record<string, string> };
  const asks: CatalogEntry['asks'] = [];
  const secretRef = (n: string) => `{secret:connector:${id}:${n}}`;

  const remote = (s.remotes ?? []).find((r: any) => r.type === 'streamable-http') ?? (s.remotes ?? [])[0];
  const pkg = (s.packages ?? []).find((p: any) => ['npm', 'pypi', 'oci'].includes(p.registryType ?? p.registry_type) && (p.transport?.type ?? 'stdio') === 'stdio');
  let connector: CatalogEntry['connector'] | null = null;

  if (pkg) {
    const type = pkg.registryType ?? pkg.registry_type;
    const ident = String(pkg.identifier ?? pkg.name);
    const version = pkg.version && pkg.version !== 'latest' ? String(pkg.version) : '';
    const extra = (pkg.packageArguments ?? pkg.package_arguments ?? []).flatMap((a: any) => (a.type === 'named' ? [a.name, String(a.value ?? a.default ?? '')] : a.value != null ? [String(a.value)] : a.default != null ? [String(a.default)] : [])).filter(Boolean);
    const env: Record<string, string> = {};
    for (const v of pkg.environmentVariables ?? pkg.environment_variables ?? []) {
      const secret = !!(v.isSecret ?? v.is_secret);
      env[v.name] = secret ? secretRef(v.name) : String(v.value ?? v.default ?? '');
      asks.push({ name: v.name, description: String(v.description ?? ''), secret, required: !!(v.isRequired ?? v.is_required), where: 'env' });
    }
    if (type === 'npm') connector = { ...base, transport: 'stdio', command: 'npx', args: ['-y', version ? `${ident}@${version}` : ident, ...extra], env, needs: 'Node.js' };
    else if (type === 'pypi') connector = { ...base, transport: 'stdio', command: 'uvx', args: [version ? `${ident}@${version}` : ident, ...extra], env, needs: 'uv (Python)' };
    else connector = { ...base, transport: 'stdio', command: 'docker', args: ['run', '-i', '--rm', ...Object.keys(env).flatMap((k) => ['-e', k]), version ? `${ident}:${version}` : ident, ...extra], env, needs: 'Docker' };
  } else if (remote?.url) {
    const headers: Record<string, string> = {};
    for (const h of remote.headers ?? []) {
      const secret = !!(h.isSecret ?? h.is_secret);
      headers[h.name] = secret ? secretRef(h.name) : String(h.value ?? h.default ?? '');
      asks.push({ name: h.name, description: String(h.description ?? ''), secret, required: !!(h.isRequired ?? h.is_required), where: 'header' });
    }
    // A remote server with no headers to fill in usually signs in through the browser when it needs to.
    connector = { ...base, transport: remote.type === 'sse' ? 'sse' : 'http', url: String(remote.url), headers, auth: asks.length ? 'none' : 'oauth' };
  }
  if (!connector) return null;
  return { name: String(s.name), title, description: base.about, version: String(s.version ?? ''), website: s.websiteUrl ?? s.website_url, repository: s.repository?.url, connector, asks };
}

/** Searches the registry. Only the newest version of each server is kept. */
export async function searchRegistry(query: string, f: typeof fetch = fetch, limit = 30): Promise<CatalogEntry[]> {
  const q = encodeURIComponent(query.trim());
  let res: Response | null = null;
  for (const path of [`/v0.1/servers?search=${q}&limit=${limit}&version=latest`, `/v0/servers?search=${q}&limit=${limit}`]) {
    res = await f(`${REGISTRY}${path}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
    if (res.ok) break;
  }
  if (!res?.ok) throw new Error(`The MCP registry answered HTTP ${res?.status}.`);
  const j: any = await res.json();
  const seen = new Set<string>();
  const out: CatalogEntry[] = [];
  for (const item of j.servers ?? []) {
    const meta = item?._meta?.['io.modelcontextprotocol.registry/official'];
    if (meta && meta.isLatest === false) continue;
    const e = toEntry(item);
    if (e && !seen.has(e.name)) {
      seen.add(e.name);
      out.push(e);
    }
  }
  return out;
}
