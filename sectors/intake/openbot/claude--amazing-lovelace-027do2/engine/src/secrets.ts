// API keys and connector tokens. The desktop app keeps them in the OS keychain and hands them to the engine when it
// starts and whenever one changes: one JSON line each on the engine's standard input. The engine holds them in memory
// only and never writes them to disk or sends them anywhere but their own service.
export class Secrets {
  private readonly values = new Map<string, string>();
  private readonly listeners = new Set<(name: string) => void>();

  constructor(initial: Record<string, string | undefined> = {}) {
    for (const [k, v] of Object.entries(initial)) if (v) this.values.set(k, v);
  }

  /** Keys from environment variables, for running the engine on its own during development. */
  static fromEnv(env: Record<string, string | undefined> = process.env): Secrets {
    return new Secrets({ openai: env.OPENAI_API_KEY, anthropic: env.ANTHROPIC_API_KEY, openrouter: env.OPENROUTER_API_KEY, brave: env.BRAVE_API_KEY });
  }

  get(name: string): string | null {
    return this.values.get(name) ?? null;
  }
  has(name: string): boolean {
    return this.values.has(name);
  }
  set(name: string, value: string | null): void {
    if (value) this.values.set(name, value);
    else this.values.delete(name);
    for (const f of this.listeners) f(name);
  }
  names(): string[] {
    return [...this.values.keys()].sort();
  }
  onChange(f: (name: string) => void): () => void {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }

  /** Reads one line from the desktop app: {"secret": "openai", "value": "sk-..."}, value null to remove. */
  applyLine(line: string): boolean {
    try {
      const j = JSON.parse(line);
      if (typeof j?.secret !== 'string') return false;
      this.set(j.secret, typeof j.value === 'string' ? j.value : null);
      return true;
    } catch {
      return false;
    }
  }
}
