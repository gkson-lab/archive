// The keyboard shortcuts, in one table. The key handler, the tooltips, the command palette and the shortcuts sheet
// all read it, so a shortcut is shown the same way everywhere. On a Mac, ⌘ stands in for Ctrl.
import { copyLastAnswer, focusSearch, stepChat, stopAnswer, togglePanel, togglePinCurrent, toggleList } from './actions.ts';
import { getState, openChat, setState } from './store.ts';

export const isMac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform);
export const mod = isMac ? '⌘' : 'Ctrl';

export interface Shortcut {
  id: string;
  label: string;
  /** As shown: "Ctrl Shift F". */
  keys: string;
  mod?: boolean;
  shift?: boolean;
  alt?: boolean;
  key: string;
  run: () => void;
  /** Also works while typing in a field. */
  inFields?: boolean;
}

const sc = (s: Omit<Shortcut, 'keys'>): Shortcut => {
  const name = s.key === 'ArrowUp' ? '↑' : s.key === 'ArrowDown' ? '↓' : s.key === 'Escape' ? 'Esc' : s.key.toUpperCase();
  return { ...s, keys: [s.mod && mod, s.alt && (isMac ? '⌥' : 'Alt'), s.shift && 'Shift', name].filter(Boolean).join(' ') };
};

export const SHORTCUTS: Shortcut[] = [
  sc({ id: 'new', label: 'New chat', mod: true, key: 'n', run: () => openChat(null), inFields: true }),
  sc({ id: 'palette', label: 'Command palette', mod: true, key: 'k', run: () => setState((s) => ({ palette: !s.palette })), inFields: true }),
  sc({ id: 'search', label: 'Search all chats', mod: true, shift: true, key: 'f', run: focusSearch, inFields: true }),
  sc({ id: 'list', label: 'Fold the chat list', mod: true, key: 'b', run: toggleList, inFields: true }),
  sc({ id: 'panel', label: 'Side panel', mod: true, key: '.', run: () => togglePanel(), inFields: true }),
  sc({ id: 'keys', label: 'Keyboard shortcuts', mod: true, key: '/', run: () => setState((s) => ({ shortcuts: !s.shortcuts })), inFields: true }),
  sc({ id: 'stop', label: 'Stop the answer', key: 'Escape', run: stopAnswer, inFields: true }),
  sc({ id: 'prev', label: 'Previous chat', alt: true, key: 'ArrowUp', run: () => stepChat(-1), inFields: true }),
  sc({ id: 'next', label: 'Next chat', alt: true, key: 'ArrowDown', run: () => stepChat(1), inFields: true }),
  sc({ id: 'copy', label: 'Copy the last answer', mod: true, shift: true, key: 'c', run: () => void copyLastAnswer() }),
  sc({ id: 'pin', label: 'Pin or unpin the chat', mod: true, shift: true, key: 'p', run: togglePinCurrent, inFields: true }),
];

export const keysFor = (id: string) => SHORTCUTS.find((s) => s.id === id)?.keys ?? '';

/** The shortcut a key press means, if any. */
export function match(e: KeyboardEvent): Shortcut | undefined {
  const m = isMac ? e.metaKey : e.ctrlKey;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  return SHORTCUTS.find((s) => !!s.mod === m && !!s.shift === e.shiftKey && !!s.alt === e.altKey && (s.key === key || (s.key === '/' && e.code === 'Slash') || (s.key === '.' && e.code === 'Period')));
}

/** Escape stops an answer only when nothing else (a dialog, a menu, the palette) is open to take it. */
export function escapeIsFree(): boolean {
  const s = getState();
  return !s.palette && !s.shortcuts && !s.connect && !s.confirm && !document.querySelector('[role="dialog"], [role="menu"]');
}
