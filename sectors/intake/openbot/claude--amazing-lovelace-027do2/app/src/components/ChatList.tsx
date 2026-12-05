// The chat list: a search field, then the chats in Pinned, Today, This week and Earlier. Typing searches every chat's
// questions and answers on this PC (not only titles) and shows where the words were found. Each row has a menu to
// rename, pin, save as Markdown or delete; double-click renames.
import { useEffect, useMemo, useRef, useState } from 'react';
import { exportChat, removeChat, renameChat, setPinned } from '../lib/actions.ts';
import { api } from '../lib/api.ts';
import { cx, parseTime, shortDate } from '../lib/format.ts';
import { keysFor } from '../lib/keys.ts';
import { useNarrow } from '../lib/look.ts';
import { fail, openChat, setState, useApp } from '../lib/store.ts';
import type { Chat } from '../lib/types.ts';
import { Glyph } from './icons.tsx';
import { inputCls, Menu, MenuItem, MenuSep, Spinner } from './ui.tsx';

interface Hit {
  chat_id: string;
  title: string;
  message_id: number | null;
  snippet: string;
  updated_at: string;
}

function group(c: Chat, now: Date): string {
  if (c.pinned) return 'Pinned';
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const t = parseTime(c.updated_at).getTime();
  if (t >= start) return 'Today';
  if (t >= start - 6 * 86400000) return 'This week';
  return 'Earlier';
}

/** The snippet the engine sends marks found words with \u0002 … \u0003. */
function Snippet({ text }: { text: string }) {
  const parts = text.split(/\u0002|\u0003/);
  return (
    <>
      {parts.map((p, i) =>
        i % 2 ? (
          <mark key={i} className="bg-transparent font-medium text-ink underline decoration-accent decoration-2 underline-offset-2">
            {p}
          </mark>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

function ChatRow({ c, active }: { c: Chat; active: boolean }) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(c.title);
  useEffect(() => setTitle(c.title), [c.title]);
  const save = () => {
    setEditing(false);
    const t = title.trim();
    if (!t || t === c.title) return setTitle(c.title);
    void renameChat(c.id, t);
  };
  if (editing)
    return (
      <input
        autoFocus
        aria-label="Chat name"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === 'Enter') save();
          if (e.key === 'Escape') {
            e.stopPropagation();
            setTitle(c.title);
            setEditing(false);
          }
        }}
        className={cx(inputCls, 'h-9 w-full text-[13.5px]')}
      />
    );
  return (
    <div
      className={cx(
        'group relative flex h-9 items-center rounded-[10px] transition-colors',
        active ? 'bg-surface-2 text-ink' : 'text-muted hover:bg-surface-2/60 hover:text-ink',
      )}
    >
      {active && <span aria-hidden className="absolute inset-y-2 left-0 w-[2px] rounded-full bg-accent" />}
      <button
        type="button"
        aria-current={active ? 'page' : undefined}
        onClick={() => openChat(c.id)}
        onDoubleClick={() => setEditing(true)}
        className={cx('flex h-full min-w-0 flex-1 items-center gap-2 pl-3 pr-9 text-left text-[13.5px]', active && 'font-medium')}
        title={c.title}
      >
        <span className="truncate">{c.title}</span>
        {c.running && (
          <span className="ml-auto shrink-0 text-accent-text" aria-label="Answering" title="Answering">
            <Spinner size={11} />
          </span>
        )}
      </button>
      <Menu
        placement="bottom-end"
        trigger={({ ref, toggle, open }) => (
          <button
            ref={ref}
            type="button"
            aria-label={`More for ${c.title}`}
            aria-expanded={open}
            onClick={toggle}
            className={cx(
              'absolute right-1 grid size-7 place-items-center rounded-[8px] text-muted hover:bg-raised hover:text-ink',
              open ? 'opacity-100' : 'opacity-0 focus-visible:opacity-100 group-hover:opacity-100',
              c.running && !open && 'group-hover:opacity-0',
            )}
          >
            <Glyph name="more" size={15} />
          </button>
        )}
      >
        {(close) => (
          <>
            <MenuItem
              icon={<Glyph name="pin" size={15} />}
              hint={keysFor('pin')}
              onClick={() => {
                close();
                void setPinned(c.id, !c.pinned);
              }}
            >
              {c.pinned ? 'Unpin' : 'Pin'}
            </MenuItem>
            <MenuItem
              icon={<Glyph name="edit" size={15} />}
              onClick={() => {
                close();
                setEditing(true);
              }}
            >
              Rename
            </MenuItem>
            <MenuItem
              icon={<Glyph name="download" size={15} />}
              onClick={() => {
                close();
                void exportChat(c.id);
              }}
            >
              Save as Markdown
            </MenuItem>
            <MenuSep />
            <MenuItem
              icon={<Glyph name="trash" size={15} />}
              danger
              onClick={() => {
                close();
                void removeChat(c);
              }}
            >
              Delete
            </MenuItem>
          </>
        )}
      </Menu>
    </div>
  );
}

export function ChatList({ className }: { className?: string }) {
  const chats = useApp((s) => s.chats);
  const chatId = useApp((s) => s.chatId);
  const view = useApp((s) => s.view);
  const searchAt = useApp((s) => s.searchAt);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const touch = useNarrow();

  useEffect(() => {
    if (searchAt) {
      field.current?.focus();
      field.current?.select();
    }
  }, [searchAt]);

  // Search every chat once typing pauses.
  useEffect(() => {
    const query = q.trim();
    if (query.length < 2) {
      setHits(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    let dead = false;
    const t = setTimeout(() => {
      api<{ results: Hit[] }>(`/search?q=${encodeURIComponent(query)}`)
        .then((r) => !dead && setHits(r.results))
        .catch((e) => !dead && fail(e))
        .finally(() => !dead && setSearching(false));
    }, 180);
    return () => {
      dead = true;
      clearTimeout(t);
    };
  }, [q]);

  const groups = useMemo(() => {
    const now = new Date();
    const out: Record<string, Chat[]> = { Pinned: [], Today: [], 'This week': [], Earlier: [] };
    for (const c of chats) out[group(c, now)]!.push(c);
    return Object.entries(out).filter(([, list]) => list.length);
  }, [chats]);

  return (
    <div className={cx('flex w-[260px] shrink-0 flex-col border-r border-line bg-surface', className)}>
      <div className="px-3 pb-2 pt-3">
        <label className="flex h-9 items-center gap-2 rounded-[10px] px-2.5 text-muted shadow-[inset_0_0_0_1px_var(--line)] focus-within:shadow-[inset_0_0_0_1px_var(--ink)]">
          <Glyph name="search" size={14} className="text-sky" />
          <input
            ref={field}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && q) {
                e.stopPropagation();
                setQ('');
              }
              if (e.key === 'Enter' && hits?.[0]) openChat(hits[0].chat_id);
            }}
            placeholder="Search all chats"
            aria-label="Search all chats"
            className="min-w-0 flex-1 bg-transparent text-[13.5px] text-ink placeholder:text-faint focus:outline-none"
          />
          {searching ? <Spinner size={12} /> : !q && !touch && <span className="font-mono text-[10.5px] text-faint">{keysFor('search')}</span>}
        </label>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {hits ? (
          <>
            <div className="label px-3 pb-1.5 pt-2">{hits.length ? `Found in ${hits.length} ${hits.length === 1 ? 'chat' : 'chats'}` : 'Nothing found'}</div>
            {!hits.length && <p className="px-3 text-[13px] leading-relaxed text-muted">No question, answer or title has “{q.trim()}”.</p>}
            <ul>
              {hits.map((h) => (
                <li key={h.chat_id}>
                  <button
                    type="button"
                    onClick={() => openChat(h.chat_id)}
                    aria-current={view === 'chat' && chatId === h.chat_id ? 'page' : undefined}
                    className={cx(
                      'w-full rounded-[10px] px-3 py-2 text-left transition-colors',
                      view === 'chat' && chatId === h.chat_id ? 'bg-surface-2' : 'hover:bg-surface-2/60',
                    )}
                  >
                    <span className="flex items-baseline gap-2">
                      <span className="min-w-0 flex-1 truncate text-[13.5px] text-ink">{h.title}</span>
                      <span className="shrink-0 font-mono text-[10.5px] text-faint">{shortDate(h.updated_at)}</span>
                    </span>
                    {h.snippet && (
                      <span className="mt-0.5 line-clamp-2 text-[12.5px] leading-snug text-muted">
                        <Snippet text={h.snippet} />
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            {groups.map(([name, list]) => (
              <div key={name} className="mb-3">
                <div className="label px-3 pb-1 pt-2">{name}</div>
                {list.map((c) => (
                  <ChatRow key={c.id} c={c} active={view === 'chat' && chatId === c.id} />
                ))}
              </div>
            ))}
            {!chats.length && (
              <p className="px-3 pt-2 text-[13px] leading-relaxed text-muted">No chats yet. Ask something and it shows up here; chats stay on this PC.</p>
            )}
          </>
        )}
      </div>
      {!touch && (
        <button
          type="button"
          onClick={() => setState({ shortcuts: true })}
          className="flex h-10 items-center gap-2 border-t border-line px-4 text-[12px] text-faint transition-colors hover:text-ink"
        >
          <Glyph name="keyboard" size={14} />
          <span className="flex-1 text-left">Keyboard shortcuts</span>
          <span className="font-mono text-[10.5px]">{keysFor('keys')}</span>
        </button>
      )}
    </div>
  );
}
