// The app: finds the engine, loads what it knows, then shows the sidebar and the open screen. It follows the engine's
// own events (downloads, connectors), applies the theme, and listens for a few keys (Ctrl/Cmd+N for a new chat).
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, connect, engineEvents } from './lib/api.ts';
import { fail, getState, loadAll, openChat, refreshConnectors, refreshHealth, refreshModels, saveSetting, setState, toast, useApp } from './lib/store.ts';
import { inTauri, onEngine, openUrl, restartEngine, saveKey, webMode } from './lib/tauri.ts';
import type { Pull } from './lib/types.ts';
import { BotFace } from './components/BotFace.tsx';
import { isMac, OPENBOT_LOOK, Sidebar } from './components/Sidebar.tsx';
import { TailnetDots } from './components/Tailnet.tsx';
import { Glyph } from './components/icons.tsx';
import { Button, ConfirmDialog, inputCls, Spinner, Toasts } from './components/ui.tsx';
import { AgentsView } from './views/AgentsView.tsx';
import { ChatView } from './views/ChatView.tsx';
import { ConnectorsView } from './views/ConnectorsView.tsx';
import { MemoryView } from './views/MemoryView.tsx';
import { ModelsView } from './views/ModelsView.tsx';
import { SettingsView } from './views/SettingsView.tsx';

const KONAMI = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a'];

/** Dark, Light or the system's choice, and reduced motion; mirrored in localStorage for the next start (main.tsx). */
function useLook(ready: boolean) {
  const theme = useApp((s) => s.settings.theme);
  const reduced = useApp((s) => s.settings['motion.reduced']);
  useEffect(() => {
    if (!ready) return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      document.documentElement.dataset.theme = theme === 'light' ? 'light' : theme === 'system' ? (media.matches ? 'dark' : 'light') : 'dark';
    };
    apply();
    localStorage.setItem('openbot.theme', theme ?? 'dark');
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [ready, theme]);
  useEffect(() => {
    if (!ready) return;
    const m = reduced ? 'reduced' : 'system';
    document.documentElement.dataset.motion = m;
    localStorage.setItem('openbot.motion', m);
  }, [ready, reduced]);
}

function useKeys() {
  useEffect(() => {
    let at = 0;
    const on = (e: KeyboardEvent) => {
      if ((isMac ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        openChat(null);
        return;
      }
      // The old code from the arcade unlocks the Prototype look, here as on the website.
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      at = k === KONAMI[at] ? at + 1 : k === KONAMI[0] ? 1 : 0;
      if (at === KONAMI.length) {
        at = 0;
        if (getState().engine === 'ready' && !getState().settings['secret.unlocked'])
          saveSetting('secret.unlocked', true).then(() => toast('Prototype unlocked. Give an agent its look in Agents.'), fail);
      }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);
}

function Splash({ error, onRetry }: { error: string | null; onRetry: () => void }) {
  return (
    <div className="grid h-screen place-items-center bg-bg text-ink">
      <div className="flex max-w-md flex-col items-center gap-5 px-6 text-center">
        <BotFace look={OPENBOT_LOOK} size={72} />
        {error ? (
          <>
            <p className="display text-[44px]">openbot couldn’t start</p>
            <p className="text-[14px] leading-relaxed text-muted">{error}</p>
            <Button kind="primary" onClick={onRetry}>
              Try again
            </Button>
          </>
        ) : (
          <p className="label flex items-center gap-2">
            <Spinner /> Starting openbot
          </p>
        )}
      </div>
    </div>
  );
}

/** Opened in a browser without a working key: another device on the tailnet, or an old tab of browser mode. */
function Pairing({ onDone }: { onDone: () => void }) {
  const [key, setKey] = useState('');
  const local = ['127.0.0.1', 'localhost'].includes(location.hostname);
  return (
    <div className="grid h-screen place-items-center bg-bg px-6 text-ink">
      <div className="flex w-full max-w-[460px] flex-col items-center gap-5 text-center">
        <TailnetDots size={44} className="text-accent-text" />
        <h1 className="display text-[clamp(44px,9vw,64px)]">{local ? 'Start openbot again' : 'Pair this device'}</h1>
        <p className="text-[15px] leading-relaxed text-muted">
          {local
            ? 'This page needs the key openbot opens it with. Close it and start openbot with its start file; a fresh page opens.'
            : 'On the PC running openbot, open Settings, “Use openbot from your other devices”, and scan the code with this device’s camera. Or paste the access key here.'}
        </p>
        {!local && (
          <form
            className="mt-2 flex w-full items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!key.trim()) return;
              saveKey(key);
              onDone();
            }}
          >
            <input className={`${inputCls} font-mono`} value={key} onChange={(e) => setKey(e.target.value)} placeholder="Access key" autoFocus aria-label="Access key" />
            <Button kind="primary" type="submit" disabled={!key.trim()}>
              Pair
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}

function LostBanner({ onRestart }: { onRestart: () => void }) {
  const error = useApp((s) => s.engineError);
  return (
    <div role="alert" className="flex items-center gap-3 border-b border-line bg-surface px-4 py-2.5 text-[13.5px]">
      <Glyph name="warning" size={16} className="shrink-0 text-deny" />
      <span className="flex-1">
        {webMode ? 'openbot on your PC isn’t answering. Is it still running?' : 'openbot’s engine stopped.'} <span className="text-muted">{error}</span>
      </span>
      <Button size="sm" kind="primary" onClick={onRestart}>
        {inTauri ? 'Restart it' : 'Try again'}
      </Button>
    </div>
  );
}

export function App() {
  const engine = useApp((s) => s.engine);
  const error = useApp((s) => s.engineError);
  const view = useApp((s) => s.view);
  const ollamaUp = useApp((s) => s.health?.ollama.reachable);
  const [pair, setPair] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const started = useRef(false);

  const start = useCallback(async () => {
    setPair(false);
    setState({ engine: 'starting', engineError: null });
    try {
      await connect();
      await loadAll();
      setLoaded(true);
      setState({ engine: 'ready', engineError: null });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setPair(true);
      else setState({ engineError: (e as Error).message || String(e) });
    }
  }, []);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void start();
  }, [start]);

  useEffect(
    () =>
      onEngine('engine-exit', () => {
        if (getState().engine === 'ready') setState({ engine: 'lost', engineError: null });
      }),
    [],
  );

  // The engine's own events: downloads, connectors coming and going, sign-ins.
  useEffect(() => {
    if (engine !== 'ready') return;
    return engineEvents((e) => {
      if (e.type === 'pull') {
        const p = e as unknown as Pull & { type: string };
        setState((s) => ({ pulls: { ...s.pulls, [p.name]: p } }));
        if (p.done) {
          void refreshModels().catch(() => {});
          if (!p.error) toast(`${p.name} is downloaded and ready.`);
          else if (p.error !== 'Cancelled.') toast(`${p.name} didn’t download: ${p.error}`, 'error');
        }
      } else if (e.type === 'connector') void refreshConnectors().catch(() => {});
      else if (e.type === 'connector_sign_in' && typeof e.url === 'string') {
        const url = e.url;
        toast('A connector wants you to sign in.', 'info', { label: 'Sign in', run: () => void openUrl(url) });
      }
    });
  }, [engine]);

  // While Ollama is down, look again every few seconds, so starting it is enough.
  useEffect(() => {
    if (engine !== 'ready' || ollamaUp !== false) return;
    const t = setInterval(() => {
      void refreshHealth()
        .then(() => {
          if (getState().health?.ollama.reachable) return refreshModels();
        })
        .catch(() => {});
    }, 5000);
    return () => clearInterval(t);
  }, [engine, ollamaUp]);

  useLook(loaded);
  useKeys();

  if (pair) return <Pairing onDone={() => void start()} />;
  if (!loaded) return <Splash error={error} onRetry={() => void start()} />;

  const restart = async () => {
    try {
      if (inTauri) await restartEngine();
      await start();
    } catch (e) {
      setState({ engineError: (e as Error).message });
    }
  };

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-bg text-ink">
      {engine === 'lost' && <LostBanner onRestart={() => void restart()} />}
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <main className="relative min-w-0 flex-1">
          {view === 'chat' && <ChatView />}
          {view === 'agents' && <AgentsView />}
          {view === 'memory' && <MemoryView />}
          {view === 'connectors' && <ConnectorsView />}
          {view === 'models' && <ModelsView />}
          {view === 'settings' && <SettingsView />}
        </main>
      </div>
      <Toasts />
      <ConfirmDialog />
    </div>
  );
}
