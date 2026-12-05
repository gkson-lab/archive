// The chat loop. A turn stores the person's message with what openbot adds for the model (the time, memories, files,
// DeepSearch results), then lets the agent answer: it may call tools, step by step, until it answers in words or runs
// out of steps. Before every tool call the agent's permission is checked: deny means the tool isn't offered at all,
// ask shows an approval card and waits, allow runs it. Everything that happens streams to the app as events.
//
// Conversations are append-only: the system prompt is fixed when the chat starts, and each message is sent exactly as
// it was stored, so providers can reuse their cache and Claude's thinking stays valid from turn to turn.
import { z } from 'zod';
import type { Approvals } from './approvals.ts';
import { kindOf, MAX_BYTES, MAX_FILES, prepare, type Upload } from './attachments.ts';
import type { Config, PersonaDef } from './config.ts';
import type { ChatRow, FileRow, MessageRow, Store } from './db.ts';
import { deepSearch, type Source } from './deepsearch.ts';
import { CATALOG, catalogEntry } from './hardware.ts';
import { SHARED, type Memory } from './memory.ts';
import type { Gateway } from './models/gateway.ts';
import { systemPrompt } from './prompt.ts';
import { permission, type Role, type Roles } from './roles.ts';
import type { Secrets } from './secrets.ts';
import { MAX_DEPTH } from './tools/builtin.ts';
import { toolDef, type Tool, type ToolContext } from './tools/types.ts';
import type { WebDeps } from './tools/web.ts';
import type { ChatMessage, Emit, EngineEvent, Part, Think, ToolCall } from './types.ts';
import { textOf, THINK } from './types.ts';
import { cut, InputError, newId } from './util.ts';

export interface ChatDeps {
  config: Config;
  store: Store;
  secrets: Secrets;
  roles: Roles;
  memory: Memory;
  gateway: Gateway;
  approvals: Approvals;
  /** Every tool there is right now: the built-in ones and the connectors'. */
  tools: () => Tool[];
  web: WebDeps;
  /** The models downloaded in Ollama; null when Ollama isn't running. */
  installed: () => Promise<string[] | null>;
  /** The context length, in tokens, local models run with. */
  localContext: () => number;
}

export interface SendInput {
  text: string;
  /** Switches the chat to this model from this turn on. */
  model?: string;
  think?: Think;
  deepSearch?: boolean;
  attachments?: Upload[];
}

export const SendBody = z.object({
  text: z.string().max(200000).default(''),
  model: z.string().optional(),
  think: z.enum(THINK as [Think, ...Think[]]).optional(),
  deepSearch: z.boolean().optional(),
  attachments: z.array(z.object({ name: z.string().min(1).max(260), mime: z.string().max(200).default(''), data: z.string() })).max(MAX_FILES).optional(),
});

export interface MessageView {
  id: number;
  role: MessageRow['role'];
  content: string;
  context: string | null;
  reasoning: string | null;
  tool_calls: ToolCall[] | null;
  tool_call_id: string | null;
  meta: Record<string, unknown>;
  created_at: string;
}

export const view = (r: MessageRow): MessageView => ({
  id: r.id,
  role: r.role,
  content: r.content,
  context: r.context,
  reasoning: r.reasoning,
  tool_calls: r.tool_calls ? JSON.parse(r.tool_calls) : null,
  tool_call_id: r.tool_call_id,
  meta: r.meta ? JSON.parse(r.meta) : {},
  created_at: r.created_at,
});

/** One running turn: its events so far, for the app to follow and to catch up on after a reload. */
export class Turn {
  readonly events: EngineEvent[] = [];
  readonly controller = new AbortController();
  private readonly listeners = new Set<(e: EngineEvent) => void>();
  finished = false;

  constructor(readonly chatId: string) {}

  emit = (e: EngineEvent): void => {
    if (this.finished) return;
    this.events.push(e);
    for (const l of this.listeners) l(e);
    if (e.type === 'done') {
      this.finished = true;
      this.listeners.clear();
    }
  };

  /** Replays what happened so far (streamed text joined up), then follows. */
  subscribe(l: (e: EngineEvent) => void): () => void {
    for (const e of joinText(this.events)) l(e);
    if (this.finished) return () => {};
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  /** The turn as server-sent events. */
  stream(): ReadableStream<Uint8Array> {
    const enc = new TextEncoder();
    let stop = () => {};
    return new ReadableStream({
      start: (c) => {
        const ping = setInterval(() => c.enqueue(enc.encode(': ping\n\n')), 15000);
        let open = true;
        const close = () => {
          if (!open) return;
          open = false;
          clearInterval(ping);
          unsubscribe();
          c.close();
        };
        const unsubscribe = this.subscribe((e) => {
          if (!open) return;
          c.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`));
          if (e.type === 'done') queueMicrotask(close);
        });
        if (this.finished) queueMicrotask(close);
        stop = () => {
          open = false;
          clearInterval(ping);
          unsubscribe();
        };
      },
      cancel: () => stop(),
    });
  }
}

/** Events with each run of streamed text pieces joined into one, for catching up. */
export function joinText(events: EngineEvent[]): EngineEvent[] {
  const out: EngineEvent[] = [];
  for (const e of events) {
    const last = out[out.length - 1];
    const streamed = e.type === 'delta' || e.type === 'reasoning';
    if (streamed && last && last.type === e.type && last.agent === e.agent && last.depth === e.depth) out[out.length - 1] = { ...last, text: `${last.text}${e.text}` };
    else out.push(streamed ? { ...e } : e);
  }
  return out;
}

export class BusyError extends Error {}

/** Every tool call has an answer, and every answer a call: a turn stopped halfway leaves neither dangling. */
export function repair(messages: ChatMessage[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]!;
    if (m.role === 'tool') continue;
    out.push(m);
    if (m.role !== 'assistant' || !m.tool_calls?.length) continue;
    const answers = new Map<string, ChatMessage>();
    let j = i + 1;
    for (; j < messages.length && messages[j]!.role === 'tool'; j++) answers.set(messages[j]!.tool_call_id ?? '', messages[j]!);
    for (const c of m.tool_calls) out.push(answers.get(c.id) ?? { role: 'tool', tool_call_id: c.id, content: 'Not run: the turn stopped first.' });
    i = j - 1;
  }
  return out;
}

const DESCRIBE = 'Describe this image for someone who cannot see it: what it shows, the layout, colors that matter, and any text in it word for word. Be complete but plain.';

function localTime(): string {
  const d = new Date();
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return `${d.toLocaleString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })} (${zone})`;
}

const wrap = (context: string | null, text: string) => (context ? `<context>\n${context}\n</context>\n\n${text}` : text);

interface Loop {
  chatId: string;
  role: Role;
  model: string;
  think: Think;
  depth: number;
  messages: ChatMessage[];
  signal: AbortSignal;
  emit: Emit;
  /** Stores each new message of the chat. A handed-on task's messages aren't stored. */
  save?: (m: ChatMessage, reasoning: string | null, meta: Record<string, unknown>) => void;
}

const STEP_EVENTS = new Set(['tool_call', 'tool_result', 'approval_result', 'delegate_start']);

export class Chats {
  private readonly turns = new Map<string, Turn>();

  constructor(private readonly d: ChatDeps) {}

  /* ---------- settings ---------- */

  private get settings() {
    const s = this.d.store;
    return {
      think: s.setting<Think>('think', 'off'),
      profanity: s.setting<boolean>('profanity', false),
      customPersona: s.setting<string>('persona.custom', ''),
      userName: s.setting<string>('user.name', ''),
      defaultRole: s.setting<string>('role.default', 'openbot'),
      defaultModel: s.setting<string>('model.default', this.d.config.models.default),
    };
  }

  persona(id: string): PersonaDef {
    return this.d.config.personas.find((p) => p.id === id) ?? this.d.config.personas[0]!;
  }

  private system(role: Role, personaId: string): string {
    const s = this.settings;
    return systemPrompt({ role, persona: this.persona(personaId), customPersona: s.customPersona, profanity: s.profanity, agents: this.d.roles.list(), userName: s.userName || undefined });
  }

  private role(id: string): Role {
    const r = this.d.roles.get(id) ?? this.d.roles.get('openbot') ?? this.d.roles.list()[0];
    if (!r) throw new Error('There are no agents. Reset openbot’s roles.yaml.');
    return r;
  }

  /* ---------- chats ---------- */

  create(input: { roleId?: string; personaId?: string; model?: string; compare?: string } = {}): ChatRow {
    const role = this.role(input.roleId ?? this.settings.defaultRole);
    const personaId = input.personaId && this.d.config.personas.some((p) => p.id === input.personaId) ? input.personaId : role.persona;
    const model = input.model ?? this.d.gateway.resolve(role.model) ?? this.settings.defaultModel;
    return this.d.store.createChat({ id: newId(), title: 'New chat', role_id: role.id, persona_id: personaId, model, system: this.system(role, personaId), compare: input.compare });
  }

  pin(id: string, pinned: boolean): ChatRow {
    if (!this.d.store.chat(id)) throw new InputError('There is no such chat.');
    this.d.store.setPinned(id, pinned);
    return this.d.store.chat(id)!;
  }

  /* ---------- comparing models ---------- */

  /**
   * Sends one message to two or three models side by side. Each model answers in its own copy of the chat (or in a new
   * chat), and these copies stay out of the chat list until one of them is kept.
   */
  compare(input: SendInput & { models: string[]; chatId?: string; roleId?: string; personaId?: string }): { group: string; chats: ChatRow[] } {
    const models = [...new Set(input.models)];
    if (models.length < 2 || models.length > 3) throw new InputError('Pick two or three different models to compare.');
    if (!input.text.trim() && !input.attachments?.length) throw new InputError('The message is empty.');
    const src = input.chatId ? this.d.store.chat(input.chatId) : null;
    if (input.chatId && !src) throw new InputError('There is no such chat.');
    if (src && this.turns.has(src.id)) throw new BusyError('This chat is still answering. Stop it or wait.');
    const group = newId();
    const chats = models.map((model) => {
      if (!src) return this.create({ roleId: input.roleId, personaId: input.personaId, model, compare: group });
      const c = this.d.store.createChat({ id: newId(), title: src.title, role_id: src.role_id, persona_id: src.persona_id, model, system: src.system, compare: group });
      this.d.store.copyMessages(src.id, c.id);
      return c;
    });
    try {
      for (const c of chats) this.send(c.id, input);
    } catch (e) {
      this.discard(group);
      throw e;
    }
    return { group, chats };
  }

  comparison(group: string): ChatRow[] {
    return this.d.store.compareChats(group);
  }

  /**
   * Keeps one answer of a comparison as an ordinary chat and deletes the others. With `replace`, the kept chat also
   * takes the place of the chat the comparison started from: its title and pin carry over, and the old chat goes.
   */
  keep(group: string, chatId: string, replace?: string): ChatRow {
    const all = this.d.store.compareChats(group);
    if (!all.some((c) => c.id === chatId)) throw new InputError('That answer isn’t part of this comparison.');
    if (this.turns.has(chatId)) throw new BusyError('Wait for this answer to finish, or stop it, before keeping it.');
    for (const c of all) if (c.id !== chatId) this.remove(c.id);
    this.d.store.keepCompared(chatId);
    const old = replace ? this.d.store.chat(replace) : null;
    if (old && old.compare === null && !this.turns.has(old.id)) {
      this.d.store.updateChat(chatId, { title: old.title });
      this.d.store.setPinned(chatId, old.pinned === 1);
      this.remove(old.id);
    }
    return this.d.store.chat(chatId)!;
  }

  /**
   * The chat as a Markdown file: each message under who said it, reasoning folded away, tool calls left out, and the
   * sources DeepSearch read listed after the question they were for.
   */
  exportMarkdown(id: string): { name: string; text: string } {
    const chat = this.d.store.chat(id);
    if (!chat) throw new InputError('There is no such chat.');
    const role = this.d.roles.get(chat.role_id);
    const out = [`# ${chat.title}`, '', `${role?.name ?? 'openbot'} · ${chat.model} · ${chat.created_at.slice(0, 10)}`, ''];
    for (const m of this.d.store.messages(id).map(view)) {
      if (m.role === 'user') {
        out.push('## You', '', m.content.trim(), '');
        const files = this.d.store.filesFor([m.id]);
        if (files.length) out.push(`Attached: ${files.map((f) => f.name).join(', ')}`, '');
        const sources = (m.meta.sources as { n: number; title: string; url: string }[] | undefined) ?? [];
        if (sources.length) out.push('Sources read:', '', ...sources.map((x) => `${x.n}. [${x.title.replace(/[[\]]/g, '')}](${x.url})`), '');
      } else if (m.role === 'assistant' && (m.content.trim() || m.reasoning)) {
        const who = typeof m.meta.model === 'string' ? `${role?.name ?? 'openbot'} (${m.meta.model})` : (role?.name ?? 'openbot');
        out.push(`## ${who}`, '');
        if (m.reasoning?.trim()) out.push('<details><summary>Reasoning</summary>', '', m.reasoning.trim(), '', '</details>', '');
        if (m.content.trim()) out.push(m.content.trim(), '');
      }
    }
    const name = `${chat.title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim().slice(0, 80) || 'chat'}.md`;
    return { name, text: out.join('\n') };
  }

  /** Throws a comparison away, stopping any answer still running. */
  discard(group: string): void {
    for (const c of this.d.store.compareChats(group)) this.remove(c.id);
  }

  list(): (ChatRow & { running: boolean })[] {
    return this.d.store.chats().map((c) => ({ ...c, running: this.turns.has(c.id) }));
  }

  get(id: string): { chat: ChatRow; messages: MessageView[]; running: boolean; approvals: unknown[] } | null {
    const chat = this.d.store.chat(id);
    if (!chat) return null;
    return { chat, messages: this.d.store.messages(id).map(view), running: this.turns.has(id), approvals: this.d.approvals.waiting(id) };
  }

  /** Renames a chat, or switches its agent, personality or model. A new agent or personality gets a new system prompt. */
  update(id: string, patch: { title?: string; roleId?: string; personaId?: string; model?: string }): ChatRow {
    const chat = this.d.store.chat(id);
    if (!chat) throw new InputError('There is no such chat.');
    const set: Partial<ChatRow> = {};
    if (patch.title !== undefined) set.title = patch.title.trim().slice(0, 120) || chat.title;
    if (patch.model) set.model = patch.model;
    if (patch.roleId || patch.personaId) {
      const role = this.role(patch.roleId ?? chat.role_id);
      const personaId = patch.personaId ?? (patch.roleId ? role.persona : chat.persona_id);
      Object.assign(set, { role_id: role.id, persona_id: personaId, system: this.system(role, personaId) });
    }
    this.d.store.updateChat(id, set);
    return this.d.store.chat(id)!;
  }

  remove(id: string): void {
    this.stop(id);
    this.d.store.deleteChat(id);
  }

  /** Deletes a message and everything after it, to edit or retry from there. */
  truncate(chatId: string, messageId: number): number {
    if (this.turns.has(chatId)) throw new BusyError('Stop the answer first.');
    return this.d.store.deleteMessagesFrom(chatId, messageId);
  }

  running(chatId: string): Turn | undefined {
    return this.turns.get(chatId);
  }

  stop(chatId: string): boolean {
    const t = this.turns.get(chatId);
    if (!t) return false;
    t.controller.abort(new Error('stopped'));
    return true;
  }

  /* ---------- a turn ---------- */

  /** Starts a turn and returns at once; follow it through the returned Turn. */
  send(chatId: string, input: SendInput): Turn {
    if (!this.d.store.chat(chatId)) throw new InputError('There is no such chat.');
    if (this.turns.has(chatId)) throw new BusyError('This chat is still answering. Stop it or wait.');
    const text = input.text.trim();
    if (!text && !input.attachments?.length) throw new InputError('The message is empty.');
    for (const a of input.attachments ?? []) {
      if (kindOf(a.name, a.mime) === 'other') throw new InputError(`openbot can't read ${a.name}. It reads images (PNG, JPEG, WebP, GIF), PDFs and text files.`);
      if ((a.data.length * 3) / 4 > MAX_BYTES) throw new InputError(`${a.name} is larger than ${MAX_BYTES / 1024 / 1024} MB.`);
    }
    return this.start(chatId, (turn) => this.runTurn(turn, { ...input, text }));
  }

  /** Answers the last message again, after deleting the answer it had. */
  retry(chatId: string, input: { model?: string; think?: Think } = {}): Turn {
    const rows = this.d.store.messages(chatId);
    const lastUser = [...rows].reverse().find((r) => r.role === 'user');
    if (!lastUser) throw new InputError('There is no message to answer again.');
    if (this.turns.has(chatId)) throw new BusyError('This chat is still answering. Stop it or wait.');
    const after = rows.find((r) => r.id > lastUser.id);
    if (after) this.d.store.deleteMessagesFrom(chatId, after.id);
    return this.start(chatId, (turn) => this.runTurn(turn, { text: lastUser.content, ...input }, lastUser));
  }

  private start(chatId: string, job: (t: Turn) => Promise<void>): Turn {
    const turn = new Turn(chatId);
    this.turns.set(chatId, turn);
    void job(turn)
      .catch((e) => turn.emit({ type: 'error', message: (e as Error).message || String(e) }))
      .finally(() => {
        this.turns.delete(chatId);
        this.d.store.touchChat(chatId);
        turn.emit({ type: 'done', chatId, stopped: turn.controller.signal.aborted });
      });
    return turn;
  }

  /** Whether a model can answer now: downloaded (local) or its key set (cloud). */
  private async ready(ref: string): Promise<boolean> {
    const { provider, id } = this.d.gateway.parse(ref);
    const p = this.d.config.provider(provider);
    if (!p || !id) return false;
    if (!p.local) return !p.key || this.d.secrets.has(p.key);
    const installed = await this.d.installed();
    return !!installed?.some((n) => n === id || n === `${id}:latest`);
  }

  private firstCloud(): string | null {
    for (const [name, p] of Object.entries(this.d.config.models.providers)) {
      const id = this.d.config.models.service_defaults[name];
      if (!p.local && id && (!p.key || this.d.secrets.has(p.key))) return `${name}/${id}`;
    }
    return null;
  }

  /** The model that answers: the one asked for, or, when it can't, the nearest one that can, with a note saying so. */
  async pickModel(ref: string): Promise<{ ref: string; note?: string }> {
    const { provider, id } = this.d.gateway.parse(ref);
    const p = this.d.config.provider(provider);
    if (p && !p.local) {
      if (id) return { ref };
      const first = (await this.d.gateway.list(null, null)).models.find((m) => m.provider === provider);
      if (first) return { ref: first.ref };
      throw new Error(`No ${p.name} model is available. Check its key in Connectors, Model keys.`);
    }
    const installed = await this.d.installed();
    const cloud = this.firstCloud();
    if (installed === null) {
      if (cloud) return { ref: cloud, note: `Ollama isn't running, so ${cloud.split('/')[1]} answered instead.` };
      throw new Error("Ollama isn't running, so local models can't answer. Start Ollama (or install it from ollama.com), or add a cloud key in Connectors.");
    }
    const has = (x: string) => installed.some((n) => n === x || n === `${x}:latest`);
    if (has(id)) return { ref: `ollama/${id}` };
    const def = this.d.gateway.parse(this.settings.defaultModel);
    const candidates = [def.provider === 'ollama' ? def.id : '', ...CATALOG.filter((c) => c.tools).map((c) => c.id), ...installed.filter((n) => !/embed/.test(n))];
    const alt = candidates.find((c) => c && has(c));
    const label = (x: string) => catalogEntry(x)?.label ?? x;
    if (alt) return { ref: `ollama/${alt}`, note: `${label(id)} isn't downloaded, so ${label(alt)} answered. Download ${label(id)} in Models.` };
    if (cloud) return { ref: cloud, note: `No local model is downloaded, so ${cloud.split('/')[1]} answered. Download one in Models.` };
    throw new Error('No model is downloaded yet. Open Models and download one: Qwen3 4B suits almost any PC.');
  }

  /** How many characters of files or search results fit in the model's context. */
  private budget(ref: string, share: number): number {
    const local = this.d.config.provider(this.d.gateway.parse(ref).provider)?.local;
    if (!local) return Math.round(80000 * share);
    return Math.max(4000, Math.floor(this.d.localContext() * 4 * share));
  }

  private async recall(roleId: string, query: string, emit: Emit): Promise<string> {
    const found = await this.d.memory.recall(roleId, query, 8).catch(() => []);
    if (!found.length) return '';
    emit({ type: 'memories', items: found.map((m) => ({ id: m.id, text: m.text, scope: m.scope })) });
    return `What you remember (your own memory first, then the shared memory):\n${found.map((m) => `- ${m.text}${m.scope === SHARED ? ' (shared)' : ''}`).join('\n')}`;
  }

  /** The chat as the model gets it: the fixed system prompt, then every message as it was stored. */
  private history(chat: ChatRow, modelRef: string): ChatMessage[] {
    const vision = this.d.gateway.capabilities(modelRef).vision;
    const rows = this.d.store.messages(chat.id);
    const files = this.d.store.filesFor(rows.filter((r) => r.role === 'user').map((r) => r.id));
    const out: ChatMessage[] = [{ role: 'system', content: chat.system }];
    for (const r of rows) {
      const meta = r.meta ? JSON.parse(r.meta) : {};
      if (r.role === 'user') out.push({ role: 'user', content: this.userContent(r, files.filter((f) => f.message_id === r.id), vision) });
      else if (r.role === 'assistant') {
        const calls: ToolCall[] | null = r.tool_calls ? JSON.parse(r.tool_calls) : null;
        // A turn is sent back as its provider wrote it only to the same model; another model gets text and tool calls.
        out.push({ role: 'assistant', content: r.content || null, tool_calls: calls?.length ? calls : undefined, raw: r.raw && meta.model === modelRef ? JSON.parse(r.raw) : undefined });
      } else if (r.role === 'tool') out.push({ role: 'tool', tool_call_id: r.tool_call_id ?? '', content: r.content });
    }
    return repair(out);
  }

  private userContent(r: MessageRow, files: FileRow[], vision: boolean): string | Part[] {
    const images = files.filter((f) => f.kind === 'image');
    let text = wrap(r.context, r.content);
    if (!images.length) return text;
    if (!vision) {
      const unseen = images.filter((f) => !r.context?.includes(`[${f.name}:`));
      if (unseen.length) text += `\n\n[${unseen.map((f) => f.name).join(', ')}: image${unseen.length > 1 ? 's' : ''} this model can't see]`;
      return text;
    }
    return [{ type: 'text', text }, ...images.map((f) => ({ type: 'image' as const, mime: f.mime, data: Buffer.from(f.data).toString('base64') }))];
  }

  private async runTurn(turn: Turn, input: SendInput, existing?: MessageRow): Promise<void> {
    const emit = turn.emit;
    const signal = turn.controller.signal;
    let chat = this.d.store.chat(turn.chatId)!;
    if (input.model && input.model !== chat.model) {
      this.d.store.updateChat(chat.id, { model: input.model });
      chat = this.d.store.chat(chat.id)!;
    }
    const think = input.think ?? this.settings.think;
    const chatRole = this.role(chat.role_id);

    // "@coder ..." at the start hands this message to that agent.
    const lead = /^@([a-z][a-z0-9-]{0,31})\b[\s,:]*/i.exec(input.text);
    const handTo = lead ? this.d.roles.get(lead[1]!.toLowerCase()) : null;
    const actor = handTo && handTo.id !== chatRole.id ? handTo : chatRole;
    const actorModel = actor === chatRole ? chat.model : (this.d.gateway.resolve(actor.model) ?? chat.model);
    const picked = await this.pickModel((await this.ready(actorModel)) || actor === chatRole ? actorModel : chat.model);
    if (picked.note) emit({ type: 'note', text: picked.note });
    const caps = this.d.gateway.capabilities(picked.ref);

    // The person's message, with what openbot adds for the model.
    const task = actor !== chatRole ? input.text.slice(lead![0].length) || input.text : input.text;
    const context: string[] = [`Time: ${localTime()}`];
    const memories = await this.recall(actor.id, task, emit);
    if (memories) context.push(memories);
    const mentioned = [...input.text.matchAll(/(?:^|\s)@([a-z][a-z0-9-]{0,31})\b/gi)].map((m) => m[1]!.toLowerCase()).filter((id) => id !== actor.id && this.d.roles.get(id));
    if (mentioned.length && caps.tools && actor === chatRole)
      context.push(`The person mentioned ${mentioned.map((m) => `@${m}`).join(', ')}. Hand the part of the request meant for ${mentioned.length > 1 ? 'each' : 'it'} over with the delegate tool, then bring the answers together.`);
    if (actor !== chatRole) context.push(`The person handed this message to the ${actor.name} agent, which answered it.`);

    let userRow = existing;
    if (!userRow) {
      userRow = this.d.store.addMessage({ chat_id: chat.id, role: 'user', content: input.text, context: context.join('\n\n'), tool_calls: null, tool_call_id: null, raw: null, reasoning: null, meta: JSON.stringify({ think, deepSearch: !!input.deepSearch, model: picked.ref }) });
      if (this.d.store.messages(chat.id).length === 1) {
        const title = input.text.replace(/^@[a-z0-9-]+\s*/i, '').replace(/\s+/g, ' ').trim();
        this.d.store.updateChat(chat.id, { title: title ? (title.length > 60 ? `${title.slice(0, 57)}…` : title) : (input.attachments?.[0]?.name ?? 'New chat') });
      }
    }
    const userMeta: Record<string, unknown> = userRow.meta ? JSON.parse(userRow.meta) : {};

    // Attached files.
    if (input.attachments?.length && !existing) {
      const visionRef = this.d.config.models.vision;
      const canDescribe = !caps.vision && !!visionRef && (await this.ready(visionRef));
      const prepared = await prepare(input.attachments, {
        question: task,
        vision: caps.vision,
        budget: this.budget(picked.ref, 0.4),
        describe: canDescribe
          ? async (img, name) => {
              emit({ type: 'step', kind: 'describe', name });
              const r = await this.d.gateway.complete({ model: visionRef!, messages: [{ role: 'user', content: [{ type: 'text', text: DESCRIBE }, img] }], think: 'off', signal });
              return r.content;
            }
          : null,
      });
      userMeta.attachments = prepared.files.map((f) => {
        const id = this.d.store.addFile({ message_id: userRow!.id, name: f.name, mime: f.mime, kind: f.kind, data: f.bytes });
        return { id, name: f.name, mime: f.mime, kind: f.kind, size: f.bytes.length };
      });
      if (prepared.context) context.push(prepared.context);
    }

    emit({ type: 'start', chatId: chat.id, message: view({ ...userRow, meta: JSON.stringify(userMeta) }), model: picked.ref, agent: actor.id });

    // DeepSearch: plan, search, read, then answer from the sources.
    let sources: Source[] = [];
    if (input.deepSearch && !existing) {
      const recent = this.d.store
        .messages(chat.id)
        .filter((r) => (r.role === 'user' || r.role === 'assistant') && r.id !== userRow!.id && r.content)
        .slice(-4)
        .map((r) => `${r.role === 'user' ? 'Person' : 'Assistant'}: ${cut(r.content, 500)}`)
        .join('\n');
      const found = await deepSearch({
        question: task,
        recent,
        web: this.d.web,
        emit,
        signal,
        budget: this.budget(picked.ref, 0.45),
        ask: async (prompt) => (await this.d.gateway.complete({ model: picked.ref, messages: [{ role: 'user', content: prompt }], think: 'off', signal, maxTokens: 600 })).content,
      });
      sources = found.sources;
      context.push(found.context);
      userMeta.sources = sources;
    }
    if (!existing) {
      this.d.store.setContext(userRow.id, context.join('\n\n'));
      this.d.store.setMeta(userRow.id, userMeta);
    }

    const save = (m: ChatMessage, reasoning: string | null, meta: Record<string, unknown>) => {
      const row = this.d.store.addMessage({
        chat_id: chat.id,
        role: m.role as MessageRow['role'],
        content: textOf(m.content),
        context: null,
        tool_calls: m.tool_calls?.length ? JSON.stringify(m.tool_calls) : null,
        tool_call_id: m.tool_call_id ?? null,
        raw: m.raw ? JSON.stringify(m.raw) : null,
        reasoning,
        meta: JSON.stringify(meta),
      });
      emit({ type: 'message', message: view(row) });
    };

    if (actor === chatRole) {
      await this.loop({ chatId: chat.id, role: actor, model: picked.ref, think, depth: 0, messages: this.history(chat, picked.ref), signal, emit, save });
      return;
    }

    // Handed to another agent: it works in a conversation of its own and its answer joins this chat.
    const transcript = this.d.store
      .messages(chat.id)
      .filter((r) => (r.role === 'user' || r.role === 'assistant') && r.id < userRow.id && r.content)
      .slice(-6)
      .map((r) => `${r.role === 'user' ? 'Person' : 'Assistant'}: ${cut(r.content, 1500)}`)
      .join('\n\n');
    const ownContext = [`Time: ${localTime()}`, memories, transcript ? `The chat so far (for reference):\n${transcript}` : '', ...context.slice(memories ? 2 : 1).filter((c) => !c.startsWith('The person handed'))].filter(Boolean).join('\n\n');
    const steps: Record<string, unknown>[] = [];
    const r = await this.loop({
      chatId: chat.id,
      role: actor,
      model: picked.ref,
      think,
      depth: 0,
      messages: [{ role: 'system', content: this.system(actor, actor.persona) }, { role: 'user', content: wrap(ownContext, task) }],
      signal,
      emit: (e) => (STEP_EVENTS.has(e.type) && steps.push(compact(e)), emit(e)),
    });
    if (r.content || r.stopped) save({ role: 'assistant', content: r.content }, null, { model: picked.ref, agent: actor.id, steps, ...(r.stopped && { stopped: true }) });
  }

  private toolsFor(role: Role, depth: number, toolsOk: boolean): Tool[] {
    if (!toolsOk) return [];
    return this.d.tools().filter((t) => {
      if (t.name === 'delegate' && depth >= MAX_DEPTH) return false;
      if (t.available && !t.available(role)) return false;
      return t.capability === null || permission(role, t.capability) !== 'deny';
    });
  }

  /** Lets an agent answer, calling tools step by step. */
  private async loop(o: Loop): Promise<{ content: string; stopped: boolean }> {
    const caps = this.d.gateway.capabilities(o.model);
    const tag = { agent: o.role.id, depth: o.depth };
    for (let step = 0; step < o.role.max_steps; step++) {
      const tools = this.toolsFor(o.role, o.depth, caps.tools);
      const defs = tools.map(toolDef);
      const last = step === o.role.max_steps - 1;
      let streamed = '';
      let reasoned = '';
      let thinkStart = 0;
      let thinkEnd = 0;
      let res;
      try {
        res = await this.d.gateway.complete({
          model: o.model,
          messages: o.messages,
          tools: defs.length ? defs : undefined,
          // The last step must answer in words.
          toolChoice: last ? 'none' : 'auto',
          think: o.think,
          signal: o.signal,
          onDelta: (t) => {
            if (thinkStart && !thinkEnd) thinkEnd = Date.now();
            streamed += t;
            o.emit({ type: 'delta', text: t, ...tag });
          },
          onReasoning: (t) => {
            if (!thinkStart) thinkStart = Date.now();
            reasoned += t;
            o.emit({ type: 'reasoning', text: t, ...tag });
          },
          onRetry: (why) => {
            streamed = '';
            reasoned = '';
            o.emit({ type: 'retry', why, ...tag });
          },
        });
      } catch (e) {
        if (!o.signal.aborted) throw e;
        // Stopped: what was written so far stays.
        if (streamed || reasoned) o.save?.({ role: 'assistant', content: streamed }, reasoned || null, { model: o.model, agent: o.role.id, stopped: true });
        return { content: streamed, stopped: true };
      }
      const thoughtMs = thinkStart ? (thinkEnd || Date.now()) - thinkStart : 0;
      this.d.store.addUsage({ chat_id: o.chatId, model: res.model, provider: res.provider, ...res.usage });
      o.emit({ type: 'usage', model: `${res.provider}/${res.model}`, ...res.usage, ...tag });
      const msg: ChatMessage = { role: 'assistant', content: res.content || null, tool_calls: res.toolCalls.length ? res.toolCalls : undefined, raw: res.raw };
      o.messages.push(msg);
      o.save?.(msg, res.reasoning || null, { model: o.model, agent: o.role.id, thoughtMs, usage: res.usage, ms: res.ms, finish: res.finish });
      if (!res.toolCalls.length) return { content: res.content, stopped: false };

      for (const call of res.toolCalls) {
        if (o.signal.aborted) break;
        const r = await this.runTool(call, tools, o);
        const toolMsg: ChatMessage = { role: 'tool', tool_call_id: call.id, content: r.text };
        o.messages.push(toolMsg);
        o.save?.(toolMsg, null, { tool: call.function.name, summary: r.summary, ok: r.ok, agent: o.role.id, ...(r.steps.length && { steps: r.steps }) });
      }
      if (o.signal.aborted) return { content: '', stopped: true };
    }
    return { content: '', stopped: false };
  }

  private async runTool(call: ToolCall, tools: Tool[], o: Loop): Promise<{ text: string; ok: boolean; summary: string; steps: Record<string, unknown>[] }> {
    const tag = { agent: o.role.id, depth: o.depth };
    const steps: Record<string, unknown>[] = [];
    const fail = (text: string, summary = call.function.name) => {
      o.emit({ type: 'tool_result', id: call.id, ok: false, preview: text, ...tag });
      return { text, ok: false, summary, steps };
    };
    const tool = tools.find((t) => t.name === call.function.name);
    if (!tool) return fail(`There is no tool called ${call.function.name}. Your tools: ${tools.map((t) => t.name).join(', ') || 'none'}.`);
    let args: unknown;
    try {
      args = JSON.parse(call.function.arguments || '{}');
    } catch {
      return fail('The arguments were not valid JSON. Call the tool again with valid JSON.');
    }
    const parsed = tool.schema.safeParse(args);
    if (!parsed.success) return fail(`The arguments don't fit ${tool.name}: ${z.prettifyError(parsed.error)}\nCall it again with arguments that fit.`);
    const summary = tool.summary(parsed.data);
    o.emit({ type: 'tool_call', id: call.id, name: tool.name, summary, capability: tool.capability, ...tag });

    if (tool.capability) {
      const perm = permission(o.role, tool.capability);
      if (perm === 'deny') return fail(`${o.role.name} isn't allowed to use ${tool.capability}.`, summary);
      if (perm === 'ask') {
        let approvalId = '';
        const decision = await this.d.approvals.ask({ chatId: o.chatId, agent: o.role.id, tool: tool.name, capability: tool.capability, summary, args: parsed.data }, o.signal, (r) => {
          approvalId = r.id;
          o.emit({ type: 'approval', id: r.id, call: call.id, tool: tool.name, capability: tool.capability, summary, args: parsed.data, ...tag });
        });
        o.emit({ type: 'approval_result', id: approvalId, call: call.id, decision, ...tag });
        if (decision === 'deny') return fail(o.signal.aborted ? 'Not run: the chat was stopped.' : "The person declined this. Don't try it another way: carry on without it, or ask them.", summary);
        if (decision === 'always') {
          const saved = this.d.roles.save({ ...o.role, permissions: { ...o.role.permissions, [tool.capability]: 'allow' } });
          o.role = saved;
          o.emit({ type: 'role_changed', role: saved.id, capability: tool.capability, permission: 'allow' });
        }
      }
    }

    const emit: Emit = (e) => {
      if (STEP_EVENTS.has(e.type)) steps.push(compact(e));
      o.emit(e);
    };
    const ctx: ToolContext = { chatId: o.chatId, role: o.role, depth: o.depth, signal: o.signal, emit, delegate: (roleId, task) => this.delegate(roleId, task, { ...o, emit }) };
    try {
      const text = await tool.run(parsed.data, ctx);
      o.emit({ type: 'tool_result', id: call.id, ok: true, preview: cut(text, 600), ...tag });
      return { text: cut(text, 16000), ok: true, summary, steps };
    } catch (e) {
      if (o.signal.aborted) return { text: 'Stopped.', ok: false, summary, steps };
      return fail(`${tool.name} failed: ${(e as Error).message}`, summary);
    }
  }

  /** Hands a task to another agent, which works in a conversation of its own, and returns its answer. */
  private async delegate(roleId: string, task: string, parent: Loop): Promise<string> {
    const role = this.d.roles.get(roleId);
    if (!role) return `There is no agent called ${roleId}.`;
    const own = this.d.gateway.resolve(role.model);
    const picked = await this.pickModel(own && (await this.ready(own)) ? own : parent.model);
    const memories = await this.recall(role.id, task, () => {});
    const context = [`Time: ${localTime()}`, memories, `${parent.role.name} handed you this task. Your answer goes back to ${parent.role.name}, not to the person, so include everything it needs.`].filter(Boolean).join('\n\n');
    parent.emit({ type: 'delegate_start', agent: role.id, from: parent.role.id, task: cut(task, 400), model: picked.ref, depth: parent.depth + 1 });
    const r = await this.loop({
      chatId: parent.chatId,
      role,
      model: picked.ref,
      think: parent.think,
      depth: parent.depth + 1,
      messages: [{ role: 'system', content: this.system(role, role.persona) }, { role: 'user', content: wrap(context, task) }],
      signal: parent.signal,
      emit: parent.emit,
    });
    parent.emit({ type: 'delegate_end', agent: role.id, depth: parent.depth + 1, ok: !!r.content });
    if (r.stopped) return `${role.name} was stopped before it finished.`;
    return r.content ? `${role.name} answered:\n${r.content}` : `${role.name} ran out of steps without an answer.`;
  }
}

/** A step as kept with a message, for showing it again after a reload. */
function compact(e: EngineEvent): Record<string, unknown> {
  const { type, agent, depth, summary, name, ok, preview, decision, task } = e as Record<string, unknown>;
  return Object.fromEntries(Object.entries({ type, agent, depth, summary, name, ok, preview: typeof preview === 'string' ? preview.slice(0, 300) : undefined, decision, task }).filter(([, v]) => v !== undefined));
}
