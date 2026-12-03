import { z } from 'zod';
import type { Capability, Role } from '../roles.ts';
import type { Emit, ToolDef } from '../types.ts';

export interface ToolContext {
  chatId: string;
  role: Role;
  /** 0 for the agent the person talks to; 1 for an agent it handed work to. */
  depth: number;
  signal: AbortSignal;
  emit: Emit;
  /** Hands a task to another agent and returns its answer. */
  delegate(roleId: string, task: string): Promise<string>;
}

export interface Tool<A = any> {
  name: string;
  description: string;
  /** What the model sends is checked against this before the tool runs. */
  schema: z.ZodType<A>;
  /** JSON Schema sent to the model. Built from `schema` unless given (connector tools bring their own). */
  parameters?: Record<string, unknown>;
  /** The permission this tool needs. Null: always allowed (recalling memory, handing work to another agent). */
  capability: Capability | null;
  /** One line saying what this call will do, for approval cards and the steps list. */
  summary(args: A): string;
  run(args: A, ctx: ToolContext): Promise<string>;
  /** Whether an agent gets this tool at all, beyond its permissions (the file tools need a folder). */
  available?(role: Role): boolean;
}

export function toolDef(t: Tool): ToolDef {
  let parameters = t.parameters;
  if (!parameters) {
    const { $schema: _s, ...rest } = z.toJSONSchema(t.schema, { target: 'draft-7', io: 'input' }) as Record<string, unknown>;
    parameters = rest;
  }
  return { type: 'function', function: { name: t.name, description: t.description, parameters } };
}
