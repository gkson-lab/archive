// Updates from GitHub. When openbot opens on the PC it runs on, it asks the engine whether GitHub has a newer
// openbot and, if so, asks you here. "Update now" fetches the new source; "Restart now" closes openbot and starts it
// again through its start file, which rebuilds it in a window of its own and reopens it. An installed openbot can't
// replace itself, so for it the dialog opens the new release's page instead.
import { useEffect, useState } from 'react';
import { api } from '../lib/api.ts';
import { fail, getState, setState, toast, useApp } from '../lib/store.ts';
import { inTauri, openUrl, quitApp, webMode } from '../lib/tauri.ts';
import type { UpdateCheck } from '../lib/types.ts';
import { Button, Dialog, Spinner } from './ui.tsx';

/** Asks the engine. With `quiet`, says nothing unless there is an update. */
export async function checkForUpdate(quiet: boolean): Promise<void> {
  try {
    const u = await api<UpdateCheck>('/update');
    if (u.available) setState({ update: u });
    else if (!quiet) toast(u.error ? `Couldn’t check for updates: ${u.error}` : 'openbot is up to date.', u.error ? 'error' : 'info');
  } catch (e) {
    if (!quiet) fail(e);
  }
}

/** Looks once, a few seconds after openbot opens, unless switched off in Settings. Only on the PC openbot runs on. */
export function useUpdateCheck(): void {
  const ready = useApp((s) => s.engine === 'ready');
  useEffect(() => {
    if (!ready || webMode || (!inTauri && !import.meta.env.VITE_CHECK_UPDATES) || getState().health?.viaTailnet) return;
    const t = setTimeout(() => {
      if (getState().settings['update.check'] !== false) void checkForUpdate(true);
    }, 3000);
    return () => clearTimeout(t);
    // Once per opening of the app.
  }, [ready]);
}

export function UpdateDialog() {
  const u = useApp((s) => s.update);
  const [step, setStep] = useState<'ask' | 'working' | 'done' | 'error'>('ask');
  const [error, setError] = useState('');
  useEffect(() => {
    if (u) setStep('ask');
  }, [u]);
  if (!u) return null;
  const close = () => step !== 'working' && setState({ update: null });
  const installer = u.mode === 'installer';

  const update = async () => {
    setStep('working');
    try {
      await api('/update/apply', { method: 'POST' });
      setStep('done');
    } catch (e) {
      setError((e as Error).message);
      setStep('error');
    }
  };
  const restart = async () => {
    try {
      await api('/update/restart', { method: 'POST' });
      await quitApp();
    } catch (e) {
      fail(e);
    }
  };

  const title = step === 'done' ? 'Updated' : step === 'error' ? 'The update didn’t work' : installer ? `openbot ${u.latest} is out` : 'An update for openbot is ready';
  return (
    <Dialog
      open
      onClose={close}
      title={title}
      footer={
        step === 'ask' ? (
          <>
            <Button kind="ghost" onClick={close}>
              Not now
            </Button>
            {installer ? (
              <Button
                kind="primary"
                icon="external"
                data-autofocus
                onClick={() => {
                  void openUrl(u.url);
                  close();
                }}
              >
                Download it
              </Button>
            ) : (
              <Button kind="primary" icon="download" data-autofocus onClick={() => void update()}>
                Update now
              </Button>
            )}
          </>
        ) : step === 'done' ? (
          <>
            <Button kind="ghost" onClick={close}>
              Later
            </Button>
            <Button kind="primary" icon="retry" data-autofocus onClick={() => void restart()}>
              Restart now
            </Button>
          </>
        ) : step === 'error' ? (
          <>
            <Button kind="ghost" icon="external" onClick={() => void openUrl(u.url)}>
              See it on GitHub
            </Button>
            <Button kind="primary" data-autofocus onClick={close}>
              Close
            </Button>
          </>
        ) : null
      }
    >
      {step === 'ask' && (
        <>
          <p className="text-[14px] leading-relaxed text-muted">
            {installer
              ? `You have ${u.current}. Download the new installer from GitHub and run it; your chats, memory and keys stay.`
              : `GitHub has ${u.behind > 1 ? `${u.behind} changes` : 'a change'} you don’t have yet. openbot downloads ${u.mode === 'git' ? 'them with git' : 'the new version'}, then restarts to rebuild. Your chats, memory and keys stay.`}
          </p>
          {u.changes.length > 0 && (
            <ul className="mt-4 divide-y divide-line border-y border-line">
              {u.changes.map((c, i) => (
                <li key={i} className="truncate py-2 text-[13.5px]" title={c}>
                  {c}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 font-mono text-[11.5px] text-faint">
            {u.current} → {u.latest}
          </p>
        </>
      )}
      {step === 'working' && (
        <p className="flex items-center gap-2.5 text-[14px] text-muted" role="status">
          <Spinner /> Downloading the update from GitHub…
        </p>
      )}
      {step === 'done' && (
        <p className="text-[14px] leading-relaxed text-muted">
          The new version is downloaded. openbot closes and starts again: a window shows it rebuilding, which takes a few minutes, then openbot opens by itself. Answers still being written are stopped.
        </p>
      )}
      {step === 'error' && (
        <p role="alert" className="text-[14px] leading-relaxed text-muted">
          {error}
        </p>
      )}
    </Dialog>
  );
}
