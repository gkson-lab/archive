// The command palette (Ctrl K): one field that finds chats, screens and actions by a few letters of their name.
// Arrow keys move, Enter runs, Escape closes. Actions show their shortcut, so the palette also teaches them.
import { useEffect, useMemo, useRef, useState } from 'react';
import { copyLastAnswer, exportChat, focusSearch, togglePanel, togglePinCurrent, toggleList } from '../lib/actions.ts';
import { cx } from '../lib/format.ts';
import { keysFor } from '../lib/keys.ts';
import { api } from '../lib/api.ts';
import { fail, getState, openChat, openView, refreshChats, saveSetting, setState, useApp, type View } from '../lib/store.ts';
import { Glyph, type GlyphName } from './icons.tsx';
import { checkForUpdate } from './UpdateDialog.tsx';

interface Command {
  id: string;
  label: string;
  group: 'Actions' | 'Go to' | 'Chats' | 'Models' | 'Agents';
  icon: GlyphName;
  keys?: string;
  run: () => void;
}

/** Scores how well the letters of `q` appear, in order, in `text`: word starts and runs score higher. 0 is no match. */
export function fuzzy(q: string, text: string): number {
  const s = text.toLowerCase();
  const query = q.toLowerCase().trim();
  if (!query) return 1;
  if (s.includes(query)) return 100 - s.indexOf(query) + (s.startsWith(query) ? 50 : 0);
  let at = 0;
  let score = 0;
  let last = -2;
  for (const ch of query) {
    if (ch === ' ') continue;
    const i = s.indexOf(ch, at);
    if (i < 0) return 0;
    score += i === last + 1 ? 3 : 1;
    if (i === 0 || /[\s\-_/.:]/.test(s[i - 1]!)) score += 2;
    last = i;
    at = i + 1;
  }
  return score;
}

const SCREENS: { view: View; label: string; icon: GlyphName }[] = [
  { view: 'agents', label: 'Agents', icon: 'agents' },
  { view: 'memory', label: 'Memory', icon: 'memory' },
  { view: 'connectors', label: 'Connectors', icon: 'connectors' },
  { view: 'models', label: 'Models', icon: 'models' },
  { view: 'remote', label: 'Phone & other PCs', icon: 'phone' },
  { view: 'settings', label: 'Settings', icon: 'settings' },
];

function useCommands(): Command[] {
  const chats = useApp((s) => s.chats);
  const chatId = useApp((s) => s.chatId);
  const view = useApp((s) => s.view);
  const models = useApp((s) => s.models);
  const roles = useApp((s) => s.roles);
  const theme = useApp((s) => s.settings.theme);
  const draft = useApp((s) => s.draft);
  return useMemo(() => {
    const open = view === 'chat' ? chats.find((c) => c.id === chatId) : undefined;
    const pick = async (patch: { model?: string; roleId?: string }) => {
      const id = getState().chatId;
      if (getState().view !== 'chat' || !id) {
        setState((s) => ({
          view: 'chat',
          draft: {
            ...s.draft,
            ...(patch.roleId ? { roleId: patch.roleId, personaId: null, model: null } : {}),
            ...(patch.model ? { model: patch.model } : {}),
          },
        }));
        return;
      }
      try {
        await api(`/chats/${id}`, { method: 'PATCH', json: patch });
        await refreshChats();
      } catch (e) {
        fail(e);
      }
    };
    const list: Command[] = [
      { id: 'new', group: 'Actions', label: 'New chat', icon: 'plus', keys: keysFor('new'), run: () => openChat(null) },
      { id: 'search', group: 'Actions', label: 'Search all chats', icon: 'search', keys: keysFor('search'), run: focusSearch },
      { id: 'connect', group: 'Actions', label: 'Connect GPT or Claude', icon: 'key', run: () => setState({ connect: 'pick' }) },
      { id: 'compare', group: 'Actions', label: 'Compare models', icon: 'columns', run: () => setState({ view: 'compare', compareGroup: null }) },
      {
        id: 'think',
        group: 'Actions',
        label: draft.think === 'off' ? 'Turn Think on' : 'Turn Think off',
        icon: 'info',
        run: () => setState((s) => ({ draft: { ...s.draft, think: s.draft.think === 'off' ? 'medium' : 'off' } })),
      },
      {
        id: 'deep',
        group: 'Actions',
        label: draft.deepSearch ? 'Turn DeepSearch off' : 'Turn DeepSearch on',
        icon: 'globe',
        run: () => setState((s) => ({ draft: { ...s.draft, deepSearch: !s.draft.deepSearch } })),
      },
      {
        id: 'theme',
        group: 'Actions',
        label: theme === 'light' ? 'Use the dark theme' : 'Use the light theme',
        icon: 'settings',
        run: () => void saveSetting('theme', theme === 'light' ? 'dark' : 'light').catch(fail),
      },
      { id: 'list', group: 'Actions', label: 'Fold or show the chat list', icon: 'chats', keys: keysFor('list'), run: toggleList },
      { id: 'update', group: 'Actions', label: 'Check for updates', icon: 'retry', run: () => void checkForUpdate(false) },
      { id: 'keys', group: 'Actions', label: 'Keyboard shortcuts', icon: 'keyboard', keys: keysFor('keys'), run: () => setState({ shortcuts: true }) },
    ];
    if (open) {
      list.push(
        { id: 'pin', group: 'Actions', label: open.pinned ? 'Unpin this chat' : 'Pin this chat', icon: 'pin', keys: keysFor('pin'), run: togglePinCurrent },
        { id: 'export', group: 'Actions', label: 'Save this chat as Markdown', icon: 'download', run: () => void exportChat(open.id) },
        { id: 'copy', group: 'Actions', label: 'Copy the last answer', icon: 'copy', keys: keysFor('copy'), run: () => void copyLastAnswer() },
        { id: 'sources', group: 'Actions', label: 'Show sources', icon: 'globe', run: () => setState({ panel: 'sources' }) },
        { id: 'steps', group: 'Actions', label: 'Show steps', icon: 'panel', keys: keysFor('panel'), run: () => togglePanel('steps') },
      );
    }
    for (const s of SCREENS) list.push({ id: `view:${s.view}`, group: 'Go to', label: s.label, icon: s.icon, run: () => openView(s.view) });
    for (const r of roles)
      list.push({ id: `role:${r.id}`, group: 'Agents', label: `Talk to ${r.name}`, icon: 'agents', run: () => void pick({ roleId: r.id }) });
    for (const m of models?.models ?? [])
      if (m.ready) list.push({ id: `model:${m.ref}`, group: 'Models', label: `Use ${m.label}`, icon: 'models', run: () => void pick({ model: m.ref }) });
    for (const c of chats) list.push({ id: `chat:${c.id}`, group: 'Chats', label: c.title, icon: c.pinned ? 'pin' : 'chats', run: () => openChat(c.id) });
    return list;
  }, [chats, chatId, view, models, roles, theme, draft]);
}

export function Palette() {
  const open = useApp((s) => s.palette);
  const commands = useCommands();
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQ('');
    setAt(0);
    const before = document.activeElement as HTMLElement | null;
    return () => before?.focus?.();
  }, [open]);

  const shown = useMemo(() => {
    if (!q.trim()) return commands.filter((c) => c.group !== 'Models' && c.group !== 'Agents').slice(0, 40);
    return commands
      .map((c) => ({ c, score: fuzzy(q, c.label) + (c.group === 'Actions' ? 2 : 0) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 40)
      .map((x) => x.c);
  }, [commands, q]);

  useEffect(() => setAt(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-at="${at}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [at]);

  if (!open) return null;
  const close = () => setState({ palette: false });
  const run = (c: Command | undefined) => {
    if (!c) return;
    close();
    c.run();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 px-4 pt-[12vh]"
      onPointerDown={(e) => e.target === e.currentTarget && close()}
    >
      <div role="dialog" aria-modal aria-label="Command palette" className="rise w-full max-w-[580px] overflow-hidden rounded-[16px] bg-raised shadow-float">
        <div className="flex items-center gap-3 border-b border-line px-4">
          <Glyph name="search" size={16} className="text-sky" />
          <input
            ref={field}
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            role="combobox"
            aria-expanded
            aria-controls="palette-list"
            aria-activedescendant={shown[at] ? `palette-${at}` : undefined}
            placeholder="Find a chat, a screen or an action"
            aria-label="Find a chat, a screen or an action"
            className="h-13 min-w-0 flex-1 bg-transparent py-4 text-[15px] text-ink placeholder:text-faint focus:outline-none"
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                close();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setAt((i) => Math.min(shown.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setAt((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                run(shown[at]);
              }
            }}
          />
          <kbd className="font-mono text-[11px] text-faint">Esc</kbd>
        </div>
        <ul ref={listRef} id="palette-list" role="listbox" aria-label="Results" className="max-h-[52vh] overflow-y-auto p-1.5">
          {shown.map((c, i) => (
            <li key={c.id} id={`palette-${i}`} data-at={i} role="option" aria-selected={i === at}>
              {(i === 0 || shown[i - 1]!.group !== c.group) && !q.trim() && <div className="label px-3 pb-1 pt-2.5">{c.group}</div>}
              <button
                type="button"
                tabIndex={-1}
                onPointerMove={() => setAt(i)}
                onClick={() => run(c)}
                className={cx(
                  'flex h-10 w-full items-center gap-3 rounded-[10px] px-3 text-left text-[14px]',
                  i === at ? 'bg-surface-2 text-ink' : 'text-muted',
                )}
              >
                <Glyph name={c.icon} size={15} className={cx('shrink-0', i === at ? 'text-sky' : 'text-faint')} />
                <span className="min-w-0 flex-1 truncate">{c.label}</span>
                {q.trim() && <span className="shrink-0 text-[11px] text-faint">{c.group}</span>}
                {c.keys && <span className="shrink-0 font-mono text-[11px] text-faint">{c.keys}</span>}
              </button>
            </li>
          ))}
          {!shown.length && <li className="px-3 py-6 text-center text-[13.5px] text-muted">Nothing matches “{q.trim()}”.</li>}
        </ul>
      </div>
    </div>
  );
}
