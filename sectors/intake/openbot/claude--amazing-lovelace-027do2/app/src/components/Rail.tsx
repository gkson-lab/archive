// The rail: a narrow column of icons down the left edge. New chat, search and the chat list at the top; the screens
// in the middle; the phone screen and Settings at the bottom. The current screen is marked by a filled square and a
// heavier stroke, not by color alone. Tooltips name each item and its shortcut.
import { focusSearch, toggleList } from '../lib/actions.ts';
import { cx } from '../lib/format.ts';
import { keysFor } from '../lib/keys.ts';
import { OPENBOT_LOOK } from '../lib/look.ts';
import { openChat, openView, useApp, type View } from '../lib/store.ts';
import { BotFace } from './BotFace.tsx';
import { TailnetDots, useBurst, useTailnet } from './Tailnet.tsx';
import { Glyph, type GlyphName } from './icons.tsx';

const SCREENS: { view: View; label: string; icon: GlyphName }[] = [
  { view: 'agents', label: 'Agents', icon: 'agents' },
  { view: 'memory', label: 'Memory', icon: 'memory' },
  { view: 'connectors', label: 'Connectors', icon: 'connectors' },
  { view: 'models', label: 'Models', icon: 'models' },
];

function RailButton({ label, keys, current, pressed, onClick, children }: { label: string; keys?: string; current?: boolean; pressed?: boolean; onClick: () => void; children: React.ReactNode }) {
  const tip = keys ? `${label} (${keys})` : label;
  return (
    <button
      type="button"
      onClick={onClick}
      title={tip}
      aria-label={tip}
      aria-current={current ? 'page' : undefined}
      aria-pressed={pressed}
      className={cx('grid size-10 place-items-center rounded-[10px] transition-colors', current || pressed ? 'bg-surface-2 text-ink' : 'text-muted hover:bg-surface-2/60 hover:text-ink')}
    >
      {children}
    </button>
  );
}

export function Rail() {
  const view = useApp((s) => s.view);
  const chatId = useApp((s) => s.chatId);
  const list = useApp((s) => s.list);
  const look = useApp((s) => s.roles.find((r) => r.id === 'openbot')?.look ?? OPENBOT_LOOK);
  const { active, reasons } = useTailnet();
  const burst = useBurst(active);
  const fresh = view === 'chat' && !chatId;
  return (
    <nav aria-label="openbot" className="flex w-14 shrink-0 flex-col items-center gap-1 border-r border-line bg-surface py-3">
      <button type="button" onClick={() => openChat(null)} title="openbot" aria-label="openbot, new chat" className="mb-2 grid size-10 place-items-center rounded-full">
        <BotFace look={look} size={28} />
      </button>
      <button
        type="button"
        onClick={() => openChat(null)}
        title={`New chat (${keysFor('new')})`}
        aria-label={`New chat (${keysFor('new')})`}
        aria-current={fresh ? 'page' : undefined}
        className={cx('grid size-10 place-items-center rounded-[10px] transition-colors', fresh ? 'bg-accent text-accent-ink' : 'text-ink shadow-[inset_0_0_0_1px_var(--line-2)] hover:bg-surface-2')}
      >
        <Glyph name="plus" size={18} strokeWidth={1.9} />
      </button>
      <RailButton label="Search all chats" keys={keysFor('search')} onClick={focusSearch}>
        <Glyph name="search" size={18} className="text-sky" />
      </RailButton>
      <RailButton label={list ? 'Fold the chat list' : 'Show the chat list'} keys={keysFor('list')} pressed={list} onClick={toggleList}>
        <Glyph name="chats" size={18} strokeWidth={list ? 1.9 : 1.6} className="text-sky" />
      </RailButton>

      <div className="my-2 h-px w-6 bg-line" />
      {SCREENS.map((s) => (
        <RailButton key={s.view} label={s.label} current={view === s.view} onClick={() => openView(s.view)}>
          <Glyph name={s.icon} size={19} strokeWidth={view === s.view ? 1.9 : 1.6} className="text-sky" />
        </RailButton>
      ))}

      <div className="flex-1" />
      <RailButton label={active ? `Phone & other PCs. ${reasons.join(' ')}` : 'Phone & other PCs'} current={view === 'remote'} onClick={() => openView('remote')}>
        <span className="relative grid place-items-center text-sky">
          <Glyph name="phone" size={19} strokeWidth={view === 'remote' ? 1.9 : 1.6} />
          {active && (
            <span className="absolute -right-2 -top-1.5 rounded-full bg-surface p-[1px]">
              <TailnetDots key={burst} size={10} />
            </span>
          )}
        </span>
      </RailButton>
      <RailButton label="Settings" current={view === 'settings'} onClick={() => openView('settings')}>
        <Glyph name="settings" size={19} strokeWidth={view === 'settings' ? 1.9 : 1.6} className="text-sky" />
      </RailButton>
    </nav>
  );
}
