// A chat shown as turns: the person's message, then everything the agent did (thinking, steps, handing work to
// other agents, searching) and its answer. Turns come from the saved messages, or, while an answer is being
// written, from the engine's live events. Both give the same shape, so they look the same on screen.
import type { Approval, EngineEvent, Message, Source, Step } from './types.ts';

export type StepStatus = 'running' | 'waiting' | 'ok' | 'fail' | 'denied';

export type Item =
  | { kind: 'thought'; text: string; ms: number; live: boolean; agent?: string; depth: number }
  | { kind: 'text'; text: string; agent?: string; depth: number }
  | { kind: 'step'; id: string; name: string; summary: string; status: StepStatus; preview?: string; agent?: string; depth: number }
  | { kind: 'delegate'; agent: string; task: string; model?: string; depth: number; status: 'running' | 'ok' | 'fail'; preview: string }
  | { kind: 'search'; what: 'plan' | 'search' | 'read' | 'describe'; text: string; detail?: string; url?: string; ok: boolean; depth: number };

export interface TurnView {
  key: string;
  user: Message | null;
  agent: string | null;
  model: string | null;
  items: Item[];
  answer: string;
  /** The answer is still being written. */
  streaming: boolean;
  running: boolean;
  thinking: boolean;
  sources: Source[];
  memories: { id: number; text: string; scope: string }[];
  notes: string[];
  approvals: Approval[];
  error: string | null;
  stopped: boolean;
  usage: { input: number; output: number } | null;
  ms: number | null;
  answerId: number | null;
}

function blank(key: string, user: Message | null): TurnView {
  return { key, user, agent: null, model: null, items: [], answer: '', streaming: false, running: false, thinking: false, sources: (user?.meta.sources as Source[] | undefined) ?? [], memories: [], notes: [], approvals: [], error: null, stopped: false, usage: null, ms: null, answerId: null };
}

const DECLINED = /^(The person declined this|Not run: the chat was stopped)/;

/** Steps kept with a saved message (a handed-on agent's tool calls) as items. */
function stepsFrom(steps: Step[]): Item[] {
  const out: Item[] = [];
  const open = (agent?: string, depth = 0) => {
    for (let i = out.length - 1; i >= 0; i--) {
      const it = out[i]!;
      if (it.kind === 'step' && it.agent === agent && it.depth === depth && it.status === 'running') return i;
    }
    return -1;
  };
  for (const s of steps) {
    const depth = s.depth ?? 0;
    if (s.type === 'tool_call') out.push({ kind: 'step', id: `s${out.length}`, name: s.name ?? '', summary: s.summary ?? s.name ?? 'Tool', status: 'running', agent: s.agent, depth });
    else if (s.type === 'approval_result' && s.decision === 'deny') {
      const i = open(s.agent, depth);
      if (i >= 0) out[i] = { ...(out[i] as Extract<Item, { kind: 'step' }>), status: 'denied' };
    } else if (s.type === 'tool_result') {
      const i = open(s.agent, depth);
      if (i >= 0) out[i] = { ...(out[i] as Extract<Item, { kind: 'step' }>), status: s.ok ? 'ok' : 'fail', preview: s.preview };
      else {
        // A denied step was closed already, or a call failed before it started.
        const prev = out[out.length - 1];
        if (!(prev?.kind === 'step' && prev.status === 'denied' && prev.agent === s.agent)) out.push({ kind: 'step', id: `s${out.length}`, name: '', summary: 'A tool call', status: s.ok ? 'ok' : 'fail', preview: s.preview, agent: s.agent, depth });
      }
    } else if (s.type === 'delegate_start') out.push({ kind: 'delegate', agent: s.agent ?? '', task: s.task ?? '', depth, status: 'ok', preview: '' });
  }
  // Anything still open never got its answer.
  return out.map((it) => (it.kind === 'step' && it.status === 'running' ? { ...it, status: 'fail' } : it));
}

/** The saved messages of a chat as turns. */
export function turnsFrom(messages: Message[]): TurnView[] {
  const turns: TurnView[] = [];
  const results = new Map(messages.filter((m) => m.role === 'tool' && m.tool_call_id).map((m) => [m.tool_call_id!, m]));
  let cur: TurnView | null = null;
  for (const m of messages) {
    if (m.role === 'user') {
      cur = blank(`m${m.id}`, m);
      turns.push(cur);
      continue;
    }
    if (m.role !== 'assistant') continue;
    if (!cur) {
      cur = blank(`m${m.id}`, null);
      turns.push(cur);
    }
    const agent = m.meta.agent ?? cur.agent ?? undefined;
    cur.agent = agent ?? null;
    cur.model = m.meta.model ?? cur.model;
    if (m.reasoning) cur.items.push({ kind: 'thought', text: m.reasoning, ms: m.meta.thoughtMs ?? 0, live: false, agent, depth: 0 });
    if (m.meta.steps?.length) cur.items.push(...stepsFrom(m.meta.steps));
    if (m.tool_calls?.length) {
      if (m.content.trim()) cur.items.push({ kind: 'text', text: m.content, agent, depth: 0 });
      for (const c of m.tool_calls) {
        const r = results.get(c.id);
        const status: StepStatus = !r ? 'fail' : r.meta.ok ? 'ok' : DECLINED.test(r.content) ? 'denied' : 'fail';
        cur.items.push({ kind: 'step', id: c.id, name: r?.meta.tool ?? c.function.name, summary: r?.meta.summary ?? c.function.name, status, preview: r ? r.content.slice(0, 600) : 'Not run: the turn stopped first.', agent, depth: 0 });
        if (r?.meta.steps?.length) cur.items.push(...stepsFrom(r.meta.steps));
      }
    } else {
      if (cur.answer.trim()) cur.items.push({ kind: 'text', text: cur.answer, agent, depth: 0 });
      cur.answer = m.content;
      cur.answerId = m.id;
    }
    const u = m.meta.usage;
    if (u) cur.usage = { input: (cur.usage?.input ?? 0) + u.input, output: (cur.usage?.output ?? 0) + u.output };
    if (typeof m.meta.ms === 'number') cur.ms = (cur.ms ?? 0) + m.meta.ms;
    if (m.meta.stopped) cur.stopped = true;
  }
  return turns;
}

/** Builds a turn from the engine's events as they arrive. */
export class LiveTurn {
  private t: TurnView;
  private pending = '';
  private thoughtAt = 0;

  constructor(key: string, user: Message | null = null) {
    this.t = blank(key, user);
    this.t.running = true;
  }

  private items(): Item[] {
    return this.t.items;
  }

  private replace(i: number, it: Item): void {
    this.t.items = this.items().map((x, j) => (j === i ? it : x));
  }

  private findStep(id: string): number {
    return this.items().findIndex((x) => x.kind === 'step' && x.id === id);
  }

  private closeThought(): void {
    const items = this.items();
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i]!;
      if (it.kind === 'thought' && it.live) {
        this.replace(i, { ...it, live: false, ms: it.ms || Date.now() - this.thoughtAt });
        break;
      }
    }
    this.t.thinking = false;
  }

  /** Text written before a tool call wasn't the answer: it goes with the steps. */
  private flushText(): void {
    if (this.pending.trim()) this.t.items = [...this.items(), { kind: 'text', text: this.pending, agent: this.t.agent ?? undefined, depth: 0 }];
    this.pending = '';
  }

  private lastDelegate(agent: string): number {
    const items = this.items();
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i]!;
      if (it.kind === 'delegate' && it.agent === agent && it.status === 'running') return i;
    }
    return -1;
  }

  apply(e: EngineEvent): void {
    const t = this.t;
    const depth: number = e.depth ?? 0;
    switch (e.type) {
      case 'start':
        t.user = e.message as Message;
        t.sources = (t.user.meta.sources as Source[] | undefined) ?? [];
        t.agent = e.agent;
        t.model = e.model;
        break;
      case 'note':
        t.notes = [...t.notes, e.text];
        break;
      case 'memories':
        t.memories = e.items ?? [];
        break;
      case 'step': {
        this.closeThought();
        const what = e.kind as 'plan' | 'search' | 'read' | 'describe';
        const text =
          what === 'plan' ? `Planned ${e.queries?.length ?? 0} searches` : what === 'search' ? `Searched for “${e.query}”` : what === 'read' ? `Read ${e.title || e.url}` : `Described ${e.name}`;
        const detail = what === 'plan' ? (e.queries ?? []).join(' · ') : what === 'search' ? (e.error ? e.error : `${e.count ?? 0} results`) : e.error;
        t.items = [...this.items(), { kind: 'search', what, text, detail, url: e.url, ok: e.ok !== false && !e.error, depth: 0 }];
        break;
      }
      case 'reasoning': {
        if (depth > 0) break;
        const items = this.items();
        const last = items[items.length - 1];
        if (last?.kind === 'thought' && last.live) this.replace(items.length - 1, { ...last, text: last.text + e.text });
        else {
          this.flushText();
          this.thoughtAt = Date.now();
          t.items = [...this.items(), { kind: 'thought', text: e.text, ms: 0, live: true, agent: e.agent, depth: 0 }];
        }
        t.thinking = true;
        break;
      }
      case 'delta': {
        if (depth > 0) {
          const i = this.lastDelegate(e.agent);
          const it = this.items()[i];
          if (it?.kind === 'delegate') this.replace(i, { ...it, preview: (it.preview + e.text).slice(-400) });
          break;
        }
        if (t.thinking) this.closeThought();
        this.pending += e.text;
        if (e.agent) t.agent = e.agent;
        break;
      }
      case 'retry':
        if (depth === 0) {
          this.pending = '';
          t.items = this.items().filter((x) => !(x.kind === 'thought' && x.live));
          t.thinking = false;
        }
        t.notes = [...t.notes, `Trying again: ${e.why}`];
        break;
      case 'usage':
        t.usage = { input: (t.usage?.input ?? 0) + (e.input ?? 0), output: (t.usage?.output ?? 0) + (e.output ?? 0) };
        break;
      case 'tool_call':
        this.closeThought();
        if (depth === 0) this.flushText();
        t.items = [...this.items(), { kind: 'step', id: e.id, name: e.name, summary: e.summary, status: 'running', agent: e.agent, depth }];
        break;
      case 'approval': {
        const i = this.findStep(e.call);
        const it = this.items()[i];
        if (it?.kind === 'step') this.replace(i, { ...it, status: 'waiting' });
        t.approvals = [...t.approvals.filter((a) => a.id !== e.id), { id: e.id, call: e.call, chatId: undefined, agent: e.agent, tool: e.tool, capability: e.capability, summary: e.summary, args: e.args }];
        break;
      }
      case 'approval_result': {
        const i = this.findStep(e.call);
        const it = this.items()[i];
        if (it?.kind === 'step') this.replace(i, { ...it, status: e.decision === 'deny' ? 'denied' : 'running' });
        t.approvals = t.approvals.filter((a) => a.id !== e.id);
        break;
      }
      case 'tool_result': {
        const i = this.findStep(e.id);
        const it = this.items()[i];
        if (it?.kind === 'step') this.replace(i, { ...it, status: it.status === 'denied' ? 'denied' : e.ok ? 'ok' : 'fail', preview: e.preview });
        else t.items = [...this.items(), { kind: 'step', id: e.id, name: '', summary: 'A tool call', status: e.ok ? 'ok' : 'fail', preview: e.preview, agent: e.agent, depth }];
        break;
      }
      case 'delegate_start':
        this.closeThought();
        t.items = [...this.items(), { kind: 'delegate', agent: e.agent, task: e.task ?? '', model: e.model, depth, status: 'running', preview: '' }];
        break;
      case 'delegate_end': {
        const i = this.lastDelegate(e.agent);
        const it = this.items()[i];
        if (it?.kind === 'delegate') this.replace(i, { ...it, status: e.ok ? 'ok' : 'fail' });
        break;
      }
      case 'message': {
        const m = e.message as Message;
        if (m.role === 'assistant' && !m.tool_calls?.length) t.answerId = m.id;
        break;
      }
      case 'error':
        t.error = e.message || 'Something went wrong.';
        break;
      case 'done':
        this.closeThought();
        t.running = false;
        t.stopped = !!e.stopped;
        t.items = this.items().map((x) => (x.kind === 'step' && (x.status === 'running' || x.status === 'waiting') ? { ...x, status: 'fail' } : x.kind === 'delegate' && x.status === 'running' ? { ...x, status: 'fail' } : x));
        t.approvals = [];
        break;
    }
  }

  get started(): boolean {
    return !!this.t.user && this.t.user.id > 0;
  }

  view(): TurnView {
    const t = this.t;
    return { ...t, answer: this.pending, streaming: t.running && !!this.pending && !t.thinking };
  }
}
