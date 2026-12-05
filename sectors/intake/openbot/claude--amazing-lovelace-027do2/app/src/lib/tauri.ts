// The desktop shell's features, with stand-ins for running the interface in a browser during development.
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

export const inTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** The engine served these pages itself: the start scripts' browser mode, or another device over Tailscale. The API
 *  is then on the same address, under /api, and needs the key the page was opened with (#key=...). */
export const webMode = !inTauri && !import.meta.env.DEV;

const KEY = 'openbot.key';

/** Keeps the key from the address (#key=...) and takes it out of the address bar and history. */
export function takeKeyFromUrl(): void {
  if (!webMode) return;
  const m = /[#&]key=([\w-]+)/.exec(location.hash);
  if (!m) return;
  localStorage.setItem(KEY, m[1]!);
  history.replaceState(null, '', location.pathname + location.search);
}
export const saveKey = (key: string | null) => (key ? localStorage.setItem(KEY, key.trim()) : localStorage.removeItem(KEY));

export interface EngineInfo {
  /** The API's address, like http://127.0.0.1:51234. */
  base: string;
  token: string;
  ready: boolean;
  error?: string | null;
}

/** Where the engine listens. In the app the shell starts it; in development it is whatever VITE_ENGINE_URL says. */
export async function engineInfo(): Promise<EngineInfo> {
  if (webMode) return { base: `${location.origin}/api`, token: localStorage.getItem(KEY) ?? '', ready: true };
  if (!inTauri) {
    const url = new URL(import.meta.env.VITE_ENGINE_URL ?? 'http://127.0.0.1:8787');
    return { base: url.origin, token: import.meta.env.VITE_ENGINE_TOKEN ?? 'dev', ready: true };
  }
  const i = await invoke<{ port: number; token: string; ready: boolean; error?: string | null }>('engine_info');
  return { base: `http://127.0.0.1:${i.port}`, token: i.token, ready: i.ready && !!i.port, error: i.error };
}

export function onEngine(event: 'engine-ready' | 'engine-exit', f: (payload: unknown) => void): () => void {
  if (!inTauri) return () => {};
  let off: (() => void) | null = null;
  let dead = false;
  void listen(event, (e) => f(e.payload)).then((u) => (dead ? u() : (off = u)));
  return () => {
    dead = true;
    off?.();
  };
}

/** Closes openbot (after an update, once the start file is on its way to reopen it). */
export async function quitApp(): Promise<void> {
  if (inTauri) await invoke('quit');
}

export async function restartEngine(): Promise<void> {
  if (inTauri) await invoke('restart_engine');
}

/** Hands a key to the engine, which asks the desktop app (or, in browser mode, the OS directly) to keep it in the
 *  OS keychain. */
export async function setSecret(name: string, value: string | null, put: (name: string, value: string | null) => Promise<void>): Promise<void> {
  await put(name, value);
}

export async function pickFolder(): Promise<string | null> {
  if (!inTauri) return window.prompt('Folder path')?.trim() || null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const r = await open({ directory: true, multiple: false });
  return typeof r === 'string' ? r : null;
}

export async function pickFile(): Promise<string | null> {
  if (!inTauri) return window.prompt('File path')?.trim() || null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const r = await open({ directory: false, multiple: false });
  return typeof r === 'string' ? r : null;
}

export async function openUrl(url: string): Promise<void> {
  if (!inTauri) {
    window.open(url, '_blank', 'noopener');
    return;
  }
  const { openUrl: open } = await import('@tauri-apps/plugin-opener');
  await open(url);
}

/** Saves text to a file the person picks. */
export async function saveText(name: string, text: string): Promise<boolean> {
  if (!inTauri) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/yaml' }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    return true;
  }
  // The shell asks where to save and writes the file itself, so the pages can't write anywhere else.
  return await invoke<boolean>('save_text', { name, contents: text });
}
