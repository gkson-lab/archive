// Things the app does from more than one place: the rail, the chat list, the header, the command palette and the
// shortcuts all call these, so each action behaves the same wherever it starts.
import { api } from './api.ts';
import { ask, fail, getState, openChat, refreshChats, setState, toast, type PanelTab } from './store.ts';
import { NARROW } from './look.ts';
import { saveText } from './tauri.ts';
import type { Chat } from './types.ts';

export function toggleList(): void {
  const s = getState();
  if (window.matchMedia(NARROW).matches) return setState({ drawer: !s.drawer });
  localStorage.setItem('openbot.list', s.list ? 'folded' : 'open');
  setState({ list: !s.list });
}

/** Opens the side panel on a tab, or closes it when that tab is already showing. */
export function togglePanel(tab?: PanelTab): void {
  const s = getState();
  if (!tab) return setState({ panel: s.panel ? null : 'steps' });
  setState({ panel: s.panel === tab ? null : tab });
}

export function focusSearch(): void {
  setState((s) => ({ view: 'chat', list: true, drawer: window.matchMedia(NARROW).matches, searchAt: s.searchAt + 1 }));
}

const current = (): Chat | undefined => {
  const s = getState();
  return s.view === 'chat' && s.chatId ? s.chats.find((c) => c.id === s.chatId) : undefined;
};

export async function setPinned(id: string, pinned: boolean): Promise<void> {
  try {
    await api(`/chats/${id}`, { method: 'PATCH', json: { pinned } });
    await refreshChats();
  } catch (e) {
    fail(e);
  }
}

export function togglePinCurrent(): void {
  const c = current();
  if (c) void setPinned(c.id, !c.pinned);
}

export async function renameChat(id: string, title: string): Promise<void> {
  try {
    await api(`/chats/${id}`, { method: 'PATCH', json: { title } });
    await refreshChats();
  } catch (e) {
    fail(e);
  }
}

export async function removeChat(c: Chat): Promise<void> {
  if (!(await ask({ title: 'Delete this chat?', text: `“${c.title}” and its answers are deleted from this PC. Memories the agents saved from it stay.`, ok: 'Delete', danger: true }))) return;
  try {
    await api(`/chats/${c.id}`, { method: 'DELETE' });
    if (getState().chatId === c.id) openChat(null);
    await refreshChats();
  } catch (e) {
    fail(e);
  }
}

/** Saves a chat as a Markdown file the person picks. */
export async function exportChat(id = getState().chatId): Promise<void> {
  if (!id) return toast('Open a chat to save it.');
  try {
    const { name, text } = await api<{ name: string; text: string }>(`/chats/${id}/export`);
    if (await saveText(name, text)) toast(`Saved ${name}.`);
  } catch (e) {
    fail(e);
  }
}

export function stopAnswer(): void {
  const s = getState();
  if (s.chatId && s.turns.at(-1)?.running) void api(`/chats/${s.chatId}/stop`, { method: 'POST' }).catch(fail);
}

export async function copyLastAnswer(): Promise<void> {
  const answer = [...getState().turns].reverse().find((t) => t.answer)?.answer;
  if (!answer) return toast('There’s no answer to copy yet.');
  try {
    await navigator.clipboard.writeText(answer);
    toast('Copied the last answer.');
  } catch (e) {
    fail(e);
  }
}

/** The previous (-1) or next (+1) chat in the list, pinned ones first, as the list shows them. */
export function stepChat(by: -1 | 1): void {
  const s = getState();
  if (!s.chats.length) return;
  const at = s.chatId ? s.chats.findIndex((c) => c.id === s.chatId) : -1;
  const next = at < 0 ? (by > 0 ? 0 : s.chats.length - 1) : Math.min(s.chats.length - 1, Math.max(0, at + by));
  openChat(s.chats[next]!.id);
}
