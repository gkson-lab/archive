// Everything openbot keeps on disk, in one SQLite file in the data folder: chats and their messages, files attached
// to messages, memories, the agents you made or changed, settings and usage. API keys are never stored here: they
// live in the OS keychain and reach the engine only in memory.
import { Database } from 'bun:sqlite';
import { now } from './util.ts';

export interface ChatRow {
  id: string;
  title: string;
  role_id: string;
  persona_id: string;
  model: string;
  /** The system prompt, fixed when the chat starts so the conversation stays the same from turn to turn. */
  system: string;
  created_at: string;
  updated_at: string;
}
export interface MessageRow {
  id: number;
  chat_id: string;
  role: 'user' | 'assistant' | 'tool' | 'system';
  /** What the person wrote or the model answered. */
  content: string;
  /** For a person's message: what openbot added for the model (time, memories, attached text). Shown on request. */
  context: string | null;
  tool_calls: string | null;
  tool_call_id: string | null;
  raw: string | null;
  reasoning: string | null;
  meta: string | null;
  created_at: string;
}
export interface FileRow {
  id: number;
  message_id: number;
  name: string;
  mime: string;
  kind: 'image' | 'text' | 'pdf' | 'other';
  data: Uint8Array;
}
export interface MemoryRow {
  id: number;
  /** "shared", or the id of the agent whose private memory this is. */
  scope: string;
  text: string;
  embedding: string | null;
  source_chat: string | null;
  created_at: string;
  updated_at: string;
}

const SCHEMA = `
create table if not exists chats (
  id text primary key, title text not null, role_id text not null, persona_id text not null, model text not null,
  system text not null, created_at text not null, updated_at text not null);
create table if not exists messages (
  id integer primary key autoincrement, chat_id text not null references chats(id) on delete cascade,
  role text not null, content text not null, context text, tool_calls text, tool_call_id text, raw text,
  reasoning text, meta text, created_at text not null);
create index if not exists messages_chat on messages(chat_id, id);
create table if not exists files (
  id integer primary key autoincrement, message_id integer not null references messages(id) on delete cascade,
  name text not null, mime text not null, kind text not null, data blob not null);
create index if not exists files_message on files(message_id);
create table if not exists memories (
  id integer primary key autoincrement, scope text not null, text text not null, embedding text,
  source_chat text, created_at text not null, updated_at text not null);
create index if not exists memories_scope on memories(scope);
create table if not exists roles (id text primary key, def text not null, custom integer not null);
create table if not exists settings (key text primary key, value text not null);
create table if not exists usage (
  id integer primary key autoincrement, chat_id text, model text not null, provider text not null,
  input integer not null, output integer not null, estimated integer not null, at text not null);
`;

export class Store {
  readonly db: Database;

  constructor(path = ':memory:') {
    this.db = new Database(path, { create: true });
    this.db.exec('pragma journal_mode = wal; pragma foreign_keys = on; pragma busy_timeout = 3000;');
    this.db.exec(SCHEMA);
  }

  close(): void {
    this.db.close();
  }

  /* ---------- chats ---------- */

  createChat(c: Omit<ChatRow, 'created_at' | 'updated_at'>): ChatRow {
    const at = now();
    const row = { ...c, created_at: at, updated_at: at };
    this.db.query('insert into chats values ($id, $title, $role_id, $persona_id, $model, $system, $created_at, $updated_at)').run(prefix(row));
    return row;
  }
  chat(id: string): ChatRow | null {
    return this.db.query<ChatRow, [string]>('select * from chats where id = ?').get(id);
  }
  chats(): ChatRow[] {
    return this.db.query<ChatRow, []>('select * from chats order by updated_at desc').all();
  }
  updateChat(id: string, set: Partial<Pick<ChatRow, 'title' | 'role_id' | 'persona_id' | 'model' | 'system'>>): void {
    const keys = Object.keys(set) as (keyof typeof set)[];
    if (!keys.length) return;
    const sql = `update chats set ${keys.map((k) => `${k} = $${k}`).join(', ')}, updated_at = $updated_at where id = $id`;
    this.db.query(sql).run(prefix({ ...set, updated_at: now(), id }));
  }
  touchChat(id: string): void {
    this.db.query('update chats set updated_at = ? where id = ?').run(now(), id);
  }
  deleteChat(id: string): void {
    this.db.query('delete from chats where id = ?').run(id);
  }

  /* ---------- messages ---------- */

  addMessage(m: Omit<MessageRow, 'id' | 'created_at'>): MessageRow {
    const row = { ...m, created_at: now() };
    const r = this.db
      .query('insert into messages (chat_id, role, content, context, tool_calls, tool_call_id, raw, reasoning, meta, created_at) values ($chat_id, $role, $content, $context, $tool_calls, $tool_call_id, $raw, $reasoning, $meta, $created_at)')
      .run(prefix(row));
    return { ...row, id: Number(r.lastInsertRowid) };
  }
  messages(chatId: string): MessageRow[] {
    return this.db.query<MessageRow, [string]>('select * from messages where chat_id = ? order by id').all(chatId);
  }
  setMeta(messageId: number, meta: Record<string, unknown>): void {
    this.db.query('update messages set meta = ? where id = ?').run(JSON.stringify(meta), messageId);
  }
  setContext(messageId: number, context: string | null): void {
    this.db.query('update messages set context = ? where id = ?').run(context, messageId);
  }
  /** Deletes a message and everything after it in its chat (editing or retrying a turn). */
  deleteMessagesFrom(chatId: string, messageId: number): number {
    return this.db.query('delete from messages where chat_id = ? and id >= ?').run(chatId, messageId).changes;
  }

  /* ---------- files attached to messages ---------- */

  addFile(f: Omit<FileRow, 'id'>): number {
    const r = this.db.query('insert into files (message_id, name, mime, kind, data) values (?, ?, ?, ?, ?)').run(f.message_id, f.name, f.mime, f.kind, f.data);
    return Number(r.lastInsertRowid);
  }
  filesFor(messageIds: number[]): FileRow[] {
    if (!messageIds.length) return [];
    return this.db.query<FileRow, number[]>(`select * from files where message_id in (${messageIds.map(() => '?').join(',')}) order by id`).all(...messageIds);
  }
  file(id: number): FileRow | null {
    return this.db.query<FileRow, [number]>('select * from files where id = ?').get(id);
  }

  /* ---------- memories ---------- */

  addMemory(m: { scope: string; text: string; embedding: number[] | null; source_chat: string | null }): MemoryRow {
    const at = now();
    const r = this.db
      .query('insert into memories (scope, text, embedding, source_chat, created_at, updated_at) values (?, ?, ?, ?, ?, ?)')
      .run(m.scope, m.text, m.embedding ? JSON.stringify(m.embedding) : null, m.source_chat, at, at);
    return this.memory(Number(r.lastInsertRowid))!;
  }
  memory(id: number): MemoryRow | null {
    return this.db.query<MemoryRow, [number]>('select * from memories where id = ?').get(id);
  }
  memories(scopes?: string[]): MemoryRow[] {
    if (!scopes) return this.db.query<MemoryRow, []>('select * from memories order by id desc').all();
    if (!scopes.length) return [];
    return this.db.query<MemoryRow, string[]>(`select * from memories where scope in (${scopes.map(() => '?').join(',')}) order by id desc`).all(...scopes);
  }
  updateMemory(id: number, set: { text?: string; embedding?: number[] | null; scope?: string }): void {
    const cur = this.memory(id);
    if (!cur) return;
    const embedding = set.embedding === undefined ? cur.embedding : set.embedding ? JSON.stringify(set.embedding) : null;
    this.db.query('update memories set text = ?, embedding = ?, scope = ?, updated_at = ? where id = ?').run(set.text ?? cur.text, embedding, set.scope ?? cur.scope, now(), id);
  }
  deleteMemory(id: number): void {
    this.db.query('delete from memories where id = ?').run(id);
  }

  /* ---------- agents you made, and your changes to the built-in ones ---------- */

  roleRows(): { id: string; def: string; custom: number }[] {
    return this.db.query<{ id: string; def: string; custom: number }, []>('select * from roles').all();
  }
  saveRole(id: string, def: unknown, custom: boolean): void {
    this.db.query('insert into roles (id, def, custom) values (?, ?, ?) on conflict(id) do update set def = excluded.def, custom = excluded.custom').run(id, JSON.stringify(def), custom ? 1 : 0);
  }
  deleteRole(id: string): void {
    this.db.query('delete from roles where id = ?').run(id);
  }

  /* ---------- settings ---------- */

  setting<T>(key: string, fallback: T): T {
    const row = this.db.query<{ value: string }, [string]>('select value from settings where key = ?').get(key);
    return row ? (JSON.parse(row.value) as T) : fallback;
  }
  setSetting(key: string, value: unknown): void {
    this.db.query('insert into settings (key, value) values (?, ?) on conflict(key) do update set value = excluded.value').run(key, JSON.stringify(value));
  }

  /* ---------- usage ---------- */

  addUsage(u: { chat_id: string | null; model: string; provider: string; input: number; output: number; estimated: boolean }): void {
    this.db.query('insert into usage (chat_id, model, provider, input, output, estimated, at) values (?, ?, ?, ?, ?, ?, ?)').run(u.chat_id, u.model, u.provider, u.input, u.output, u.estimated ? 1 : 0, now());
  }
  usageByModel(sinceIso: string): { model: string; provider: string; input: number; output: number; calls: number }[] {
    return this.db
      .query<{ model: string; provider: string; input: number; output: number; calls: number }, [string]>(
        'select model, provider, sum(input) as input, sum(output) as output, count(*) as calls from usage where at >= ? group by model, provider order by calls desc',
      )
      .all(sinceIso);
  }
}

/** bun:sqlite binds named parameters with their prefix: { $id: ... }. */
function prefix(o: Record<string, unknown>): Record<string, string | number | null> {
  const out: Record<string, string | number | null> = {};
  for (const [k, v] of Object.entries(o)) out[`$${k}`] = (v ?? null) as string | number | null;
  return out;
}
