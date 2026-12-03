// Memory. Every agent keeps a private memory that only it reads, and all agents share one memory. Before an agent
// answers, it recalls from its own memory first, then from the shared one. Each item records the chat it came from.
// Recall matches meaning through a small local embedding model (nomic-embed-text in Ollama) and falls back to
// matching words when that model isn't there.
import type { MemoryRow, Store } from './db.ts';
import { cosine, InputError, words } from './util.ts';

export const SHARED = 'shared';

export interface Recalled {
  id: number;
  scope: string;
  text: string;
  score: number;
}
export type Embed = (texts: string[], kind: 'document' | 'query') => Promise<number[][] | null>;

/** With this few items in a memory, recall includes all of them: a small memory is cheap to read in full. */
const SMALL = 8;

export class Memory {
  constructor(private readonly d: { store: Store; embed: Embed }) {}

  private async vector(text: string, kind: 'document' | 'query'): Promise<number[] | null> {
    try {
      return (await this.d.embed([text], kind))?.[0] ?? null;
    } catch {
      return null;
    }
  }

  /** Saves a fact to an agent's memory or the shared one. A fact already there is updated instead of repeated. */
  async save(scope: string, text: string, sourceChat: string | null): Promise<{ row: MemoryRow; updated: boolean }> {
    const clean = text.trim().replace(/\s+/g, ' ');
    if (!clean) throw new InputError('There is nothing to save.');
    if (clean.length > 1000) throw new InputError('A memory holds one fact of up to 1,000 characters. Split it up.');
    const vec = await this.vector(clean, 'document');
    const same = this.d.store.memories([scope]).find((m) => m.text.toLowerCase() === clean.toLowerCase() || (vec && m.embedding && cosine(vec, JSON.parse(m.embedding)) > 0.97));
    if (same) {
      this.d.store.updateMemory(same.id, { text: clean, embedding: vec ?? undefined });
      return { row: this.d.store.memory(same.id)!, updated: true };
    }
    return { row: this.d.store.addMemory({ scope, text: clean, embedding: vec, source_chat: sourceChat }), updated: false };
  }

  /** What an agent remembers that bears on `query`: its own memory first, then the shared one. */
  async recall(roleId: string, query: string, limit = 8): Promise<Recalled[]> {
    const qv = await this.vector(query, 'query');
    const qw = words(query);
    const pick = (scope: string, max: number): Recalled[] => {
      const rows = this.d.store.memories([scope]);
      const scored = rows.map((r) => {
        const overlap = [...words(r.text)].filter((w) => qw.has(w)).length / Math.max(1, qw.size);
        const sim = qv && r.embedding ? cosine(qv, JSON.parse(r.embedding)) : null;
        return { id: r.id, scope, text: r.text, score: sim !== null ? sim * 0.8 + overlap * 0.2 : overlap };
      });
      if (rows.length <= SMALL) return scored.sort((a, b) => b.score - a.score).slice(0, max);
      return scored.filter((r) => r.score > (qv ? 0.3 : 0)).sort((a, b) => b.score - a.score).slice(0, max);
    };
    const own = roleId === SHARED ? [] : pick(roleId, Math.ceil(limit / 2));
    return [...own, ...pick(SHARED, limit - own.length)];
  }

  /** The memories an agent may read: its own and the shared ones. */
  readable(roleId: string): MemoryRow[] {
    return this.d.store.memories([roleId, SHARED]);
  }

  list(scope?: string): MemoryRow[] {
    return this.d.store.memories(scope ? [scope] : undefined);
  }

  async update(id: number, text: string): Promise<MemoryRow> {
    const clean = text.trim().replace(/\s+/g, ' ');
    if (!clean) throw new InputError('A memory cannot be empty. Delete it instead.');
    this.d.store.updateMemory(id, { text: clean, embedding: await this.vector(clean, 'document') });
    const row = this.d.store.memory(id);
    if (!row) throw new Error('That memory no longer exists.');
    return row;
  }

  /** Moves a private memory to the shared one, so every agent knows it. */
  promote(id: number): MemoryRow {
    const row = this.d.store.memory(id);
    if (!row) throw new Error('That memory no longer exists.');
    this.d.store.updateMemory(id, { scope: SHARED });
    return this.d.store.memory(id)!;
  }

  remove(id: number): void {
    this.d.store.deleteMemory(id);
  }
}
