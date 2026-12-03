// Agents. The built-in ones come from config/roles.yaml; your changes to them and the agents you make are kept in the
// database. Each agent has allow / ask / deny permissions for what its tools may do, checked before every tool call.
import { parse } from 'yaml';
import { RoleDef, type Config } from './config.ts';
import type { Store } from './db.ts';
import type { Perm } from './types.ts';
import { InputError } from './util.ts';

export const CAPABILITIES = ['web', 'files', 'shell', 'connectors', 'memory'] as const;
export type Capability = (typeof CAPABILITIES)[number] | `connector:${string}`;

export interface Role extends RoleDef {
  /** Comes with openbot. Deleting it resets your changes instead. */
  builtin: boolean;
  /** A built-in agent you changed. */
  changed: boolean;
}

/** What an agent may do with a capability. A connector without its own setting follows the agent's connectors setting. */
export function permission(role: Pick<RoleDef, 'permissions'>, cap: Capability): Perm {
  const own = role.permissions[cap];
  if (own) return own;
  if (cap.startsWith('connector:')) return role.permissions.connectors ?? 'ask';
  return 'ask';
}

export class Roles {
  constructor(private readonly d: { config: Config; store: Store }) {}

  list(): Role[] {
    const rows = new Map(this.d.store.roleRows().map((r) => [r.id, r]));
    const out: Role[] = [];
    for (const b of this.d.config.roles) {
      const row = rows.get(b.id);
      const over = row && !row.custom ? RoleDef.safeParse({ ...b, ...JSON.parse(row.def), id: b.id }) : null;
      out.push({ ...(over?.success ? over.data : b), builtin: true, changed: !!over?.success });
    }
    for (const row of rows.values()) {
      if (!row.custom || out.some((r) => r.id === row.id)) continue;
      const def = RoleDef.safeParse(JSON.parse(row.def));
      if (def.success) out.push({ ...def.data, builtin: false, changed: false });
    }
    return out;
  }

  get(id: string): Role | null {
    return this.list().find((r) => r.id === id) ?? null;
  }

  /** Saves an agent. For a built-in one, saves your changes on top of it. */
  save(input: unknown): Role {
    const def = RoleDef.parse(input);
    const builtin = this.d.config.roles.some((r) => r.id === def.id);
    this.d.store.saveRole(def.id, def, !builtin);
    return this.get(def.id)!;
  }

  /** Deletes an agent you made, or resets a built-in one to how it shipped. */
  remove(id: string): 'deleted' | 'reset' | 'missing' {
    const builtin = this.d.config.roles.some((r) => r.id === id);
    const had = this.d.store.roleRows().some((r) => r.id === id);
    this.d.store.deleteRole(id);
    return builtin ? 'reset' : had ? 'deleted' : 'missing';
  }

  /** Imports a role file, such as one exported from the website's agent builder. */
  importYaml(text: string): Role {
    let raw: Record<string, unknown>;
    try {
      raw = (parse(text) ?? {}) as Record<string, unknown>;
    } catch (e) {
      throw new InputError(`That file is not valid YAML: ${(e as Error).message.split('\n')[0]}`);
    }
    if (typeof raw !== 'object' || !raw.name) throw new InputError('That file is not an openbot role: it has no name.');
    if (raw.model === 'undefined' || raw.model === 'any' || raw.model === null) delete raw.model;
    if (typeof raw.model === 'string' && /^(qwen|gpt-oss|gemma|llama|mistral|phi|deepseek)/.test(raw.model)) raw.model = `ollama/${raw.model}`;
    let id = String(raw.id ?? raw.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/^(\d)/, 'a$1').slice(0, 32) || 'agent';
    // An imported agent never replaces a built-in one: it gets a number instead.
    if (this.d.config.roles.some((r) => r.id === id)) {
      let n = 2;
      while (this.get(`${id}-${n}`)) n++;
      id = `${id}-${n}`;
    }
    const persona = typeof raw.persona === 'string' ? raw.persona.toLowerCase() : 'default';
    return this.save({ ...raw, id, persona: this.d.config.personas.some((p) => p.id === persona) ? persona : 'default', folders: [] });
  }
}
