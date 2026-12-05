// The sidebar: new chat, the chats grouped by day, and the five screens. The current chat or screen is marked by a
// filled pill and a heavier weight, not by color alone, and keeps that mark when the sidebar folds down to icons. On a
// phone it becomes a sheet behind a menu button: Escape closes it and focus goes back to the button.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { api } from '../lib/api.ts';
import { cx, dayGroup } from '../lib/format.ts';
import { ask, fail, getState, openChat, refreshChats, setState, useApp, type View } from '../lib/store.ts';
import type { Chat, Look } from '../lib/types.ts';
import { BotFace } from './BotFace.tsx';
import { TailnetBadge } from './Tailnet.tsx';
import { Glyph, type GlyphName } from './icons.tsx';
import { IconButton, inputCls, Menu, MenuItem, Spinner } from './ui.tsx';

export const OPENBOT_LOOK: Look = { body: '#16181d', eyes: '#8199ff', accent: '#4466ff', finish: 'gloss', gear: 'antenna' };

const SCREENS: { view: View; label: string; icon: GlyphName }[] = [
  { view: 'agents', label: 'Agents', icon: 'agents' },
  { view: 'memory', label: 'Memory', icon: 'memory' },
  { view: 'connectors', label: 'Connectors', icon: 'connectors' },
  { view: 'models', label: 'Models', icon: 'models' },
  { view: 'settings', label: 'Settings', icon: 'settings' },
];

export const isMac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform);

const NARROW = '(max-width: 760px)';
/** A phone-sized window: the sidebar becomes a sheet. */
export function useNarrow(): boolean {
  return useSyncExternalStore(
    (f) => {
      const m = window.matchMedia(NARROW);
      m.addEventListener('change', f);
      return () => m.removeEventListener('change', f);
    },
    () => window.matchMedia(NARROW).matches,
  );
}
export const mod = isMac ? '⌘' : 'Ctrl';
const NAV_ID = 'openbot-nav';

async function removeChat(c: Chat) {
  if (!(await ask({ title: 'Delete this chat?', text: `“${c.title}” and its answers are deleted from this PC. Memories the agents saved from it stay.`, ok: 'Delete', danger: true }))) return;
  try {
    await api(`/chats/${c.id}`, { method: 'DELETE' });
    if (getState().chatId === c.id) openChat(null);
    await refreshChats();
  } catch (e) {
    fail(e);
  }
}

function ChatRow({ c, active, tall }: { c: Chat; active: boolean; tall: boolean }) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(c.title);
  const save = async () => {
    setEditing(false);
    const t = title.trim();
    if (!t || t === c.title) return setTitle(c.title);
    try {
      await api(`/chats/${c.id}`, { method: 'PATCH', json: { title: t } });
      await refreshChats();
    } catch (e) {
      fail(e);
    }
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
          if (e.key === 'Enter') void save();
          if (e.key === 'Escape') {
            setTitle(c.title);
            setEditing(false);
          }
        }}
        className={cx(inputCls, 'mx-3 h-9 w-[calc(100%-24px)] text-[13.5px]')}
      />
    );
  return (
    <div className={cx('group relative flex items-center rounded-full transition-colors', tall ? 'h-11' : 'h-9', active ? 'bg-surface-2 text-ink' : 'text-muted hover:bg-surface-2/60 hover:text-ink')}>
      <button type="button" aria-current={active ? 'page' : undefined} onClick={() => openChat(c.id)} onDoubleClick={() => setEditing(true)} className={cx('flex h-full min-w-0 flex-1 items-center gap-2 pl-3.5 pr-9 text-left text-[13.5px]', active && 'font-medium')} title={c.title}>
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
          <button ref={ref} type="button" aria-label={`More for ${c.title}`} aria-expanded={open} onClick={toggle} className={cx('absolute right-1.5 grid size-7 place-items-center rounded-full text-muted hover:bg-raised hover:text-ink', open ? 'opacity-100' : 'opacity-0 focus-visible:opacity-100 group-hover:opacity-100', c.running && !open && 'group-hover:opacity-0')}>
            <Glyph name="more" size={15} />
          </button>
        )}
      >
        {(close) => (
          <>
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

export function Sidebar() {
  const chats = useApp((s) => s.chats);
  const chatId = useApp((s) => s.chatId);
  const view = useApp((s) => s.view);
  const look = useApp((s) => s.roles.find((r) => r.id === 'openbot')?.look ?? OPENBOT_LOOK);
  const narrow = useNarrow();
  const [drawer, setDrawer] = useState(false);
  const [foldedPref, setFolded] = useState(() => localStorage.getItem('openbot.sidebar') === 'folded');
  const folded = foldedPref && !narrow;
  const [filter, setFilter] = useState('');
  const trigger = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const wasOpen = useRef(false);
  const fold = (v: boolean) => {
    if (narrow) return setDrawer(!v);
    setFolded(v);
    localStorage.setItem('openbot.sidebar', v ? 'folded' : 'open');
  };
  // On a phone, picking a chat or a screen closes the sheet.
  useEffect(() => setDrawer(false), [view, chatId]);
  // The sheet: focus moves into it, Escape closes it, and focus goes back to the menu button.
  useEffect(() => {
    if (!narrow) return;
    if (drawer) {
      sheet.current?.querySelector<HTMLElement>('button')?.focus();
      const key = (e: KeyboardEvent) => e.key === 'Escape' && setDrawer(false);
      document.addEventListener('keydown', key);
      wasOpen.current = true;
      return () => document.removeEventListener('keydown', key);
    }
    if (wasOpen.current) trigger.current?.focus();
    wasOpen.current = false;
  }, [drawer, narrow]);

  const groups = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const out: Record<string, Chat[]> = { Today: [], Yesterday: [], Earlier: [] };
    for (const c of chats) if (!q || c.title.toLowerCase().includes(q)) out[dayGroup(c.updated_at)]!.push(c);
    return Object.entries(out).filter(([, list]) => list.length);
  }, [chats, filter]);

  if (folded)
    return (
      <nav id={NAV_ID} aria-label="openbot" className="flex w-[64px] shrink-0 flex-col items-center gap-1.5 border-r border-line bg-surface py-3">
        <button type="button" onClick={() => fold(false)} aria-label="Open the sidebar" aria-expanded={false} aria-controls={NAV_ID} title="Open the sidebar" className="mb-2 grid size-11 place-items-center rounded-full hover:bg-surface-2">
          <BotFace look={look} size={30} />
        </button>
        <button type="button" onClick={() => openChat(null)} aria-label={`New chat (${mod} N)`} title={`New chat (${mod} N)`} aria-current={view === 'chat' && !chatId ? 'page' : undefined} className={cx('grid size-10 place-items-center rounded-full transition-colors', view === 'chat' && !chatId ? 'bg-ink text-bg' : 'text-ink shadow-[inset_0_0_0_1px_var(--line-2)] hover:bg-surface-2')}>
          <Glyph name="plus" size={18} strokeWidth={1.9} />
        </button>
        <div className="flex-1" />
        <TailnetBadge folded />
        {SCREENS.map((s) => (
          <button key={s.view} type="button" title={s.label} aria-label={s.label} aria-current={view === s.view ? 'page' : undefined} onClick={() => setState({ view: s.view })} className={cx('grid size-10 place-items-center rounded-full transition-colors', view === s.view ? 'bg-surface-2 text-ink' : 'text-muted hover:bg-surface-2/60 hover:text-ink')}>
            <Glyph name={s.icon} size={19} strokeWidth={view === s.view ? 1.9 : 1.6} className="text-accent-text" />
          </button>
        ))}
      </nav>
    );

  if (narrow && !drawer)
    return (
      <button ref={trigger} type="button" onClick={() => setDrawer(true)} aria-label="Open the menu" aria-expanded={false} aria-controls={NAV_ID} className="fixed left-3 top-3 z-30 grid size-11 place-items-center rounded-full bg-surface shadow-float">
        <BotFace look={look} size={26} />
      </button>
    );

  const tall = narrow;
  const full = (
    <nav ref={sheet} id={NAV_ID} aria-label="openbot" className={cx('flex w-[264px] shrink-0 flex-col border-r border-line bg-surface', narrow && 'h-full w-[min(310px,86vw)] shadow-float')}>
      <div className="flex items-center gap-2.5 px-4 pb-3 pt-3.5">
        <BotFace look={look} size={28} />
        <span className="flex-1 font-display text-[20px] font-bold tracking-[-0.035em] [font-variation-settings:'opsz'_48,'wdth'_88]">openbot</span>
        <IconButton icon="sidebar" label={narrow ? 'Close the menu' : 'Fold the sidebar'} aria-expanded aria-controls={NAV_ID} size={32} onClick={() => fold(true)} />
      </div>

      <div className="px-3">
        <button type="button" onClick={() => openChat(null)} aria-current={view === 'chat' && !chatId ? 'page' : undefined} className={cx('flex w-full items-center gap-2.5 rounded-full px-4 text-[13.5px] font-semibold transition-colors', tall ? 'h-11' : 'h-10', view === 'chat' && !chatId ? 'bg-ink text-bg' : 'text-ink shadow-[inset_0_0_0_1px_var(--line-2)] hover:bg-surface-2')}>
          <Glyph name="plus" size={16} strokeWidth={2} />
          <span className="flex-1 text-left">New chat</span>
          <span className={cx('font-mono text-[11px] font-normal', view === 'chat' && !chatId ? 'text-bg/60' : 'text-faint')}>{mod} N</span>
        </button>
        {chats.length > 8 && (
          <label className="mt-2 flex h-9 items-center gap-2 border-b border-line px-1 text-muted focus-within:border-ink">
            <Glyph name="search" size={14} />
            <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find a chat" aria-label="Find a chat" className="min-w-0 flex-1 bg-transparent text-[13.5px] text-ink placeholder:text-faint focus:outline-none" />
          </label>
        )}
      </div>

      <div className="mt-4 min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {groups.map(([name, list]) => (
          <div key={name} className="mb-4">
            <div className="label px-3.5 pb-1.5">{name}</div>
            {list.map((c) => (
              <ChatRow key={c.id} c={c} active={view === 'chat' && chatId === c.id} tall={tall} />
            ))}
          </div>
        ))}
        {!chats.length && <p className="px-3.5 text-[13px] leading-relaxed text-muted">No chats yet. Ask something and it shows up here; chats stay on this PC.</p>}
        {chats.length > 0 && !groups.length && <p className="px-3.5 text-[13px] text-muted">No chat matches “{filter}”.</p>}
      </div>

      <div className="border-t border-line p-3">
        <TailnetBadge folded={false} />
        {SCREENS.map((s) => (
          <button key={s.view} type="button" aria-current={view === s.view ? 'page' : undefined} onClick={() => setState({ view: s.view })} className={cx('flex w-full items-center gap-3 rounded-full px-3.5 text-[13.5px] transition-colors', tall ? 'h-11' : 'h-9', view === s.view ? 'bg-surface-2 font-medium text-ink' : 'text-muted hover:bg-surface-2/60 hover:text-ink')}>
            <Glyph name={s.icon} size={17} strokeWidth={view === s.view ? 1.9 : 1.6} className="text-accent-text" />
            <span className="flex-1 text-left">{s.label}</span>
          </button>
        ))}
      </div>
    </nav>
  );
  if (!narrow) return full;
  return (
    <>
      <button type="button" aria-label="Close the menu" tabIndex={-1} className="fixed inset-0 z-40 bg-black/55" onClick={() => setDrawer(false)} />
      <div role="dialog" aria-modal="true" aria-label="Menu" className="fixed inset-y-0 left-0 z-50">
        {full}
      </div>
    </>
  );
}
