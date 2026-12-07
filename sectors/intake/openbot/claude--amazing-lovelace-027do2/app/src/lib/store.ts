import { setCrashReports } from './sentry.ts';
// The interface's shared state: one small store, read with useApp(selector) so a screen only redraws for what it uses.
import { useSyncExternalStore } from 'react';
import { api, ApiError } from './api.ts';
import type { TurnView } from './turns.ts';
import type { UpdateCheck } from './types.ts';
import type { Chat, Connector, Health, ModelList, Persona, Pull, RemoteStatus, Role, Settings, Think } from './types.ts';

export type View = 'chat' | 'compare' | 'agents' | 'memory' | 'connectors' | 'models' | 'remote' | 'settings';
export type PanelTab = 'sources' | 'steps' | 'files' | 'memory';
/** What the connect sheet opens on: the choice of services, or one of them. */
export type ConnectStep = 'pick' | 'openrouter' | 'openai' | 'anthropic';

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error';
  action?: { label: string; run: () => void };
}

export interface Confirm {
  title: string;
  text: string;
  ok: string;
  danger?: boolean;
  resolve: (yes: boolean) => void;
}

export interface AppState {
  engine: 'starting' | 'ready' | 'lost';
  engineError: string | null;
  view: View;
  /** The open chat; null is a new, empty chat. */
  chatId: string | null;
  chats: Chat[];
  roles: Role[];
  personas: Persona[];
  models: ModelList | null;
  settings: Settings;
  health: Health | null;
  pulls: Record<string, Pull>;
  connectors: Connector[];
  toasts: Toast[];
  confirm: Confirm | null;
  /** Remote access over Tailscale; null until known, or on another device (where it can't be read). */
  remote: RemoteStatus | null;
  /** The chat list beside the rail (folded with Ctrl B); on a phone, the drawer holding rail and list. */
  list: boolean;
  drawer: boolean;
  /** The side panel and its tab, or null when it's closed. */
  panel: PanelTab | null;
  palette: boolean;
  shortcuts: boolean;
  connect: ConnectStep | null;
  /** Bumped to put the cursor in the chat list's search field (Ctrl Shift F). */
  searchAt: number;
  /** The open comparison. */
  compareGroup: string | null;
  /** A newer openbot on GitHub, shown in the update dialog while set. */
  update: UpdateCheck | null;
  /** The open chat's turns, for the side panel and the shortcuts. */
  turns: TurnView[];
  /** What the next new chat starts with. */
  draft: { roleId: string; personaId: string | null; model: string | null; think: Think; deepSearch: boolean };
}

const EMPTY_SETTINGS: Settings = {
  'crash.reports': null,
  think: null,
  profanity: null,
  'persona.custom': null,
  'user.name': null,
  'role.default': null,
  'model.default': null,
  theme: null,
  'motion.reduced': null,
  'secret.unlocked': null,
  'ollama.url': null,
  'remote.enabled': null,
  'remote.port': null,
  'checklist.dismissed': null,
  'update.check': null,
};

let state: AppState = {
  engine: 'starting',
  engineError: null,
  view: 'chat',
  chatId: null,
  chats: [],
  roles: [],
  personas: [],
  models: null,
  settings: EMPTY_SETTINGS,
  health: null,
  pulls: {},
  connectors: [],
  toasts: [],
  confirm: null,
  remote: null,
  list: localStorage.getItem('openbot.list') !== 'folded',
  drawer: false,
  panel: null,
  palette: false,
  shortcuts: false,
  connect: null,
  searchAt: 0,
  compareGroup: null,
  update: null,
  turns: [],
  draft: { roleId: 'openbot', personaId: null, model: null, think: 'off', deepSearch: false },
};
const listeners = new Set<() => void>();

export const getState = () => state;
export function setState(patch: Partial<AppState> | ((s: AppState) => Partial<AppState>)): void {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
  for (const l of listeners) l();
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useApp<T>(select: (s: AppState) => T): T {
  return useSyncExternalStore(subscribe, () => select(state));
}

let toastId = 0;
export function toast(text: string, kind: Toast['kind'] = 'info', action?: Toast['action']): void {
  const id = ++toastId;
  setState((s) => ({ toasts: [...s.toasts.slice(-3), { id, text, kind, action }] }));
  setTimeout(() => dismissToast(id), kind === 'error' || action ? 7000 : 3500);
}
export const dismissToast = (id: number) => setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));

/** Shows an error. A request that couldn't reach the engine at all means the engine is gone. */
export function fail(e: unknown): void {
  if (e instanceof ApiError && e.status === 0 && state.engine === 'ready') {
    setState({ engine: 'lost', engineError: e.message });
    return;
  }
  toast((e as Error)?.message || String(e), 'error');
}

/** Asks a yes-or-no question in openbot's own dialog. */
export function ask(o: Omit<Confirm, 'resolve'>): Promise<boolean> {
  return new Promise((resolve) =>
    setState({
      confirm: {
        ...o,
        resolve: (yes) => {
          setState({ confirm: null });
          resolve(yes);
        },
      },
    }),
  );
}

/* ---------- loading from the engine ---------- */

export const refreshChats = async () => setState({ chats: await api<Chat[]>('/chats') });
export const refreshRoles = async () => setState({ roles: await api<Role[]>('/roles') });
export const refreshModels = async () => setState({ models: await api<ModelList>('/models') });
export const refreshHealth = async () => setState({ health: await api<Health>('/health') });
export const refreshConnectors = async () => setState({ connectors: (await api<{ connectors: Connector[] }>('/connectors')).connectors });
export async function refreshRemote(): Promise<void> {
  if (state.health?.viaTailnet) return;
  setState({ remote: await api<RemoteStatus>('/remote') });
}
export async function refreshSettings(): Promise<void> {
  const settings = await api<Settings>('/settings');
  setCrashReports(settings['crash.reports'] !== false);
  setState((s) => ({ settings, draft: { ...s.draft, think: settings.think ?? s.draft.think, roleId: settings['role.default'] ?? s.draft.roleId } }));
}

export async function loadAll(): Promise<void> {
  const [chats, roles, personas, settings, pulls] = await Promise.all([api<Chat[]>('/chats'), api<Role[]>('/roles'), api<Persona[]>('/personas'), api<Settings>('/settings'), api<Pull[]>('/models/pulls')]);
  setCrashReports(settings['crash.reports'] !== false);
  setState((s) => ({
    chats,
    roles,
    personas,
    settings,
    pulls: Object.fromEntries(pulls.map((p) => [p.name, p])),
    draft: { ...s.draft, think: settings.think ?? 'off', roleId: settings['role.default'] ?? 'openbot' },
  }));
  // The slower ones fill in when they arrive.
  void refreshModels().catch(() => {});
  void refreshHealth()
    .then(() => refreshRemote())
    .catch(() => {});
  void refreshConnectors().catch(() => {});
}

export async function saveSetting<K extends keyof Settings>(key: K, value: Settings[K]): Promise<void> {
  const before = state.settings[key];
  setState((s) => ({ settings: { ...s.settings, [key]: value } }));
  if (key === 'crash.reports') setCrashReports(value !== false);
  try {
    await api('/settings', { method: 'PATCH', json: { [key]: value } });
  } catch (e) {
    setState((s) => ({ settings: { ...s.settings, [key]: before } }));
    if (key === 'crash.reports') setCrashReports(before !== false);
    throw e;
  }
}

export function openChat(id: string | null): void {
  setState({ view: 'chat', chatId: id, drawer: false });
}

export function openView(view: View): void {
  setState({ view, drawer: false });
}

export const roleById = (id: string | null | undefined) => state.roles.find((r) => r.id === id);

/** Starts downloading an Ollama model; progress arrives as engine events. */
export async function pullModel(ref: string): Promise<void> {
  const name = ref.replace(/^ollama\//, '');
  const p = await api<Pull>('/models/pull', { method: 'POST', json: { name } });
  setState((s) => ({ pulls: { ...s.pulls, [p.name]: p } }));
}
