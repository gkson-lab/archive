// Tools every agent has: saving and recalling memories, and handing work to another agent.
import { z } from 'zod';
import { SHARED, type Memory } from '../memory.ts';
import type { Tool } from './types.ts';

export const memorySave = (memory: Memory): Tool<{ fact: string; shared?: boolean }> => ({
  name: 'memory_save',
  description:
    'Remember one lasting fact for later chats: a preference, a decision, a detail about the person or their work. Not for passing remarks or things that only matter in this chat. Set shared to true when every agent should know it; otherwise only you will.',
  schema: z.object({ fact: z.string().min(3).max(1000), shared: z.boolean().optional() }),
  capability: 'memory',
  summary: (a) => `Remember${a.shared ? ' for every agent' : ''}: "${a.fact.slice(0, 120)}"`,
  run: async ({ fact, shared }, ctx) => {
    const { updated } = await memory.save(shared ? SHARED : ctx.role.id, fact, ctx.chatId);
    return updated ? 'That was already remembered; it is updated.' : `Remembered${shared ? ' for every agent' : ''}.`;
  },
});

export const memorySearch = (memory: Memory): Tool<{ query: string }> => ({
  name: 'memory_search',
  description: 'Search your memory and the shared memory for anything about a topic.',
  schema: z.object({ query: z.string().min(2).max(300) }),
  capability: null,
  summary: (a) => `Search memory for "${a.query}"`,
  run: async ({ query }, ctx) => {
    const found = await memory.recall(ctx.role.id, query, 10);
    if (!found.length) return 'Nothing in memory about that.';
    return found.map((m) => `- ${m.text}${m.scope === SHARED ? ' (shared)' : ''}`).join('\n');
  },
});

/** How deep agents may hand work on: the agent you talk to, and the one it asks. That one can't ask a third. */
export const MAX_DEPTH = 1;

export const delegate = (roleIds: () => { id: string; name: string; job: string }[]): Tool<{ agent: string; task: string }> => ({
  name: 'delegate',
  description:
    'Hand a task to another agent and get its answer back. Give it everything it needs: it does not see this chat. Agents: ' +
    roleIds()
      .map((r) => `${r.id} (${r.job})`)
      .join('; '),
  schema: z.object({ agent: z.string().min(1), task: z.string().min(3).max(8000) }),
  capability: null,
  summary: (a) => `Ask ${a.agent}: "${a.task.slice(0, 120)}"`,
  run: async ({ agent, task }, ctx) => {
    if (ctx.depth >= MAX_DEPTH) return 'You were handed this task by another agent, so you cannot hand it on again. Do it yourself.';
    const id = agent.toLowerCase().replace(/^@/, '');
    if (id === ctx.role.id) return 'That is you. Do the task yourself.';
    if (!roleIds().some((r) => r.id === id)) return `There is no agent called ${agent}. Agents: ${roleIds().map((r) => r.id).join(', ')}.`;
    return ctx.delegate(id, task);
  },
});
