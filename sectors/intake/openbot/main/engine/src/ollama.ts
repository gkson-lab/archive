// Ollama on this PC: whether it runs, which models it has, downloads with progress, and embeddings for memory.
// Its native API (/api/...) is used here; chat goes through its OpenAI-compatible API (/v1) in models/provider.ts.
export interface Installed {
  name: string;
  sizeGb: number;
}
export interface Loaded {
  name: string;
  contextLength: number | null;
  sizeGb: number;
  /** Share of the model on the graphics card, 0 to 1. */
  onCard: number;
}
export interface PullProgress {
  status: string;
  completed?: number;
  total?: number;
}

export class Ollama {
  constructor(
    /** Where Ollama answers, without /v1: this PC's, or another one's on your tailnet (Settings, Models). */
    public base: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async get(path: string): Promise<any> {
    const res = await this.fetchImpl(`${this.base}${path}`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  async version(): Promise<string | null> {
    try {
      return String((await this.get('/api/version')).version ?? '') || null;
    } catch {
      return null;
    }
  }

  async installed(): Promise<Installed[]> {
    const j = await this.get('/api/tags');
    return (j.models ?? []).map((m: any) => ({ name: String(m.name ?? m.model), sizeGb: Math.round((Number(m.size ?? 0) / 1024 ** 3) * 10) / 10 }));
  }

  async loaded(): Promise<Loaded[]> {
    const j = await this.get('/api/ps');
    return (j.models ?? []).map((m: any) => ({
      name: String(m.name ?? m.model),
      contextLength: m.context_length != null ? Number(m.context_length) : null,
      sizeGb: Math.round((Number(m.size ?? 0) / 1024 ** 3) * 10) / 10,
      onCard: Number(m.size) > 0 ? Math.min(1, Number(m.size_vram ?? 0) / Number(m.size)) : 0,
    }));
  }

  /** Downloads a model, reporting progress as Ollama sends it (one JSON object per line). */
  async pull(name: string, onProgress: (p: PullProgress) => void, signal?: AbortSignal): Promise<void> {
    const res = await this.fetchImpl(`${this.base}/api/pull`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: name, stream: true }), signal });
    if (!res.ok || !res.body) throw new Error(`Ollama could not start the download (HTTP ${res.status}): ${(await res.text().catch(() => '')).slice(0, 200)}`);
    const decoder = new TextDecoder();
    let buffer = '';
    const handle = (line: string) => {
      if (!line.trim()) return;
      const j = JSON.parse(line);
      if (j.error) throw new Error(String(j.error));
      onProgress({ status: String(j.status ?? ''), completed: j.completed, total: j.total });
    };
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(chunk, { stream: true });
      let at;
      while ((at = buffer.indexOf('\n')) >= 0) {
        handle(buffer.slice(0, at));
        buffer = buffer.slice(at + 1);
      }
    }
    handle(buffer);
  }

  async remove(name: string): Promise<void> {
    const res = await this.fetchImpl(`${this.base}/api/delete`, { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: name }) });
    if (!res.ok) throw new Error(`Ollama could not delete ${name} (HTTP ${res.status})`);
  }

  async embed(model: string, input: string[], signal?: AbortSignal): Promise<number[][]> {
    const res = await this.fetchImpl(`${this.base}/api/embed`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, input }), signal: signal ?? AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j: any = await res.json();
    return j.embeddings ?? [];
  }

  /** Whether Ollama runs, and anything about how it runs that would make answers worse. */
  async status(expectedContext: number | null): Promise<{ reachable: boolean; version: string | null; loaded: Loaded[]; warnings: string[] }> {
    const version = await this.version();
    if (!version) return { reachable: false, version: null, loaded: [], warnings: ['Ollama is not running, so local models cannot answer. Install it from ollama.com, or start it.'] };
    const loaded = await this.loaded().catch(() => [] as Loaded[]);
    const warnings: string[] = [];
    for (const m of loaded) {
      if (expectedContext && m.contextLength !== null && m.contextLength < expectedContext)
        warnings.push(`${m.name} runs with ${m.contextLength.toLocaleString('en-US')} tokens of context, less than the ${expectedContext.toLocaleString('en-US')} openbot recommends, so Ollama quietly drops the oldest messages of long chats. See Models for the setting.`);
      if (m.onCard > 0 && m.onCard < 0.97) warnings.push(`${m.name} is only ${Math.round(m.onCard * 100)}% on the graphics card, so it runs slowly. Close programs that use the card, or pick a smaller model.`);
    }
    return { reachable: true, version, loaded, warnings };
  }
}
