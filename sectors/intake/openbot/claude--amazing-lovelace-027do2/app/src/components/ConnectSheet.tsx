// Connecting GPT or Claude. OpenRouter has a real sign-in: approve openbot in the browser and come back connected,
// with GPT, Claude and many more behind one account. OpenAI and Anthropic don't let other apps sign people in, so for
// those two the sheet opens the page where a key is made, waits for it to be pasted, checks it with the service at
// once and shows what it unlocked. Keys go to the OS keychain and only ever to their own service.
import { useEffect, useState } from 'react';
import { api } from '../lib/api.ts';
import { cx } from '../lib/format.ts';
import { refreshModels, setState, useApp, type ConnectStep } from '../lib/store.ts';
import { openUrl } from '../lib/tauri.ts';
import { Glyph } from './icons.tsx';
import { Button, Dialog, inputCls, Spinner } from './ui.tsx';

const SERVICES = {
  openrouter: { name: 'OpenRouter', gives: 'GPT, Claude, Gemini and hundreds more, billed by OpenRouter', keyPage: 'https://openrouter.ai/keys', placeholder: 'sk-or-…' },
  openai: { name: 'OpenAI', gives: 'GPT models, billed by OpenAI', keyPage: 'https://platform.openai.com/api-keys', placeholder: 'sk-…' },
  anthropic: { name: 'Anthropic', gives: 'Claude models, billed by Anthropic', keyPage: 'https://console.anthropic.com/settings/keys', placeholder: 'sk-ant-…' },
} as const;
type Service = keyof typeof SERVICES;

function Pick() {
  const rows: { id: Service; title: string; sub: string; tag?: string }[] = [
    { id: 'openrouter', title: 'Sign in with OpenRouter', sub: 'One account for GPT, Claude and more. Approve openbot in your browser; no key to copy.', tag: 'Sign in' },
    { id: 'openai', title: 'GPT from OpenAI', sub: 'Open your OpenAI key page, make a key and paste it here.' },
    { id: 'anthropic', title: 'Claude from Anthropic', sub: 'Open your Anthropic key page, make a key and paste it here.' },
  ];
  return (
    <>
      <ul className="divide-y divide-line border-y border-line">
        {rows.map((r) => (
          <li key={r.id}>
            <button type="button" data-autofocus={r.id === 'openrouter' || undefined} onClick={() => setState({ connect: r.id })} className="group flex w-full items-center gap-3 py-3.5 text-left">
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2 text-[15px] font-medium">
                  {r.title}
                  {r.tag && <span className="rounded-chip bg-accent px-1.5 py-px text-[10.5px] font-semibold text-accent-ink">{r.tag}</span>}
                </span>
                <span className="mt-0.5 block text-[13px] leading-relaxed text-muted">{r.sub}</span>
              </span>
              <Glyph name="chevronRight" size={16} className="shrink-0 text-faint group-hover:text-ink" />
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-[12.5px] leading-relaxed text-muted">
        OpenAI and Anthropic don’t let other apps use a ChatGPT or Claude subscription login, so those two connect with a key from your account. Signing in with OpenRouter reaches the same models without one.
      </p>
    </>
  );
}

function SignIn() {
  const viaTailnet = useApp((s) => !!s.health?.viaTailnet);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = async () => {
    setError(null);
    try {
      const { url } = await api<{ url: string }>('/providers/openrouter/sign-in', { method: 'POST', json: {} });
      await openUrl(url);
      setWaiting(true);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  if (viaTailnet) return <p className="text-[14px] leading-relaxed text-muted">Signing in has to happen on the PC running openbot, because OpenRouter sends the browser back to that PC. Do it there, or paste a key below.</p>;
  return (
    <div>
      <ol className="grid gap-2 text-[14px] leading-relaxed text-muted">
        <li>
          <span className="mr-2 font-mono text-[11.5px] text-faint">01</span>Your browser opens OpenRouter. Sign in or make an account.
        </li>
        <li>
          <span className="mr-2 font-mono text-[11.5px] text-faint">02</span>Approve openbot. OpenRouter sends the browser back to this PC.
        </li>
        <li>
          <span className="mr-2 font-mono text-[11.5px] text-faint">03</span>The models appear in the model picker. You can set a spending limit on OpenRouter.
        </li>
      </ol>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Button kind="primary" icon="external" onClick={() => void start()} data-autofocus>
          {waiting ? 'Open the sign-in again' : 'Sign in with OpenRouter'}
        </Button>
        {waiting && (
          <span className="flex items-center gap-2 text-[13px] text-muted" role="status">
            <Spinner size={12} /> Waiting for you to approve openbot in the browser
          </span>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-3 text-[13px] text-deny">
          {error}
        </p>
      )}
    </div>
  );
}

function PasteKey({ id }: { id: Service }) {
  const s = SERVICES[id];
  const [key, setKey] = useState('');
  const [state, setCheck] = useState<{ busy: boolean; error: string | null; models: string[] | null }>({ busy: false, error: null, models: null });
  const [opened, setOpened] = useState(false);
  const check = async (value = key) => {
    const k = value.trim();
    if (k.length < 8) return;
    setCheck({ busy: true, error: null, models: null });
    try {
      const r = await api<{ models: string[] }>(`/providers/${id}/check`, { method: 'POST', json: { key: k } });
      setCheck({ busy: false, error: null, models: r.models });
      setKey('');
      void refreshModels().catch(() => {});
      setTimeout(() => void refreshModels().catch(() => {}), 800);
    } catch (e) {
      setCheck({ busy: false, error: (e as Error).message, models: null });
    }
  };
  if (state.models)
    return (
      <div role="status">
        <p className="flex items-center gap-2 text-[15px] font-medium">
          <span className="grid size-5 place-items-center rounded-full bg-accent text-accent-ink">
            <Glyph name="check" size={12} strokeWidth={2.4} />
          </span>
          {s.name} is connected
        </p>
        <p className="mt-2 text-[13.5px] leading-relaxed text-muted">
          {state.models.length ? (
            <>
              Now in the model picker: {state.models.slice(0, 6).join(', ')}
              {state.models.length > 6 ? ` and ${state.models.length - 6} more` : ''}.
            </>
          ) : (
            'The key works. Its models appear in the model picker.'
          )}
        </p>
        <div className="mt-5 flex justify-end">
          <Button kind="primary" onClick={() => setState({ connect: null })} data-autofocus>
            Done
          </Button>
        </div>
      </div>
    );
  return (
    <div>
      <ol className="grid gap-4">
        <li className="flex gap-3">
          <span className={cx('mt-0.5 grid size-5 shrink-0 place-items-center rounded-full font-mono text-[10.5px]', opened ? 'bg-accent text-accent-ink' : 'text-muted shadow-[inset_0_0_0_1.5px_var(--line-2)]')}>{opened ? <Glyph name="check" size={11} strokeWidth={2.4} /> : 1}</span>
          <div className="min-w-0 flex-1">
            <p className="text-[14.5px]">Open your {s.name} key page and make a key</p>
            <p className="mt-0.5 text-[12.5px] text-muted">You’re probably signed in there already. Name the key “openbot” so you can find it later.</p>
            <Button
              size="sm"
              icon="external"
              className="mt-2.5"
              data-autofocus
              onClick={() => {
                setOpened(true);
                void openUrl(s.keyPage);
              }}
            >
              Open the {s.name} key page
            </Button>
          </div>
        </li>
        <li className="flex gap-3">
          <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full font-mono text-[10.5px] text-muted shadow-[inset_0_0_0_1.5px_var(--line-2)]">2</span>
          <div className="min-w-0 flex-1">
            <p className="text-[14.5px]">Paste it here</p>
            <p className="mt-0.5 text-[12.5px] text-muted">openbot checks it with {s.name} straight away, then keeps it in this PC’s keychain.</p>
            <form
              className="mt-2.5 flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void check();
              }}
            >
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                aria-label={`${s.name} key`}
                placeholder={s.placeholder}
                value={key}
                onChange={(e) => setKey(e.target.value)}
                onPaste={(e) => {
                  const v = e.clipboardData.getData('text');
                  if (v.trim().length >= 20) {
                    e.preventDefault();
                    setKey(v.trim());
                    void check(v);
                  }
                }}
                className={cx(inputCls, 'min-w-0 flex-1 font-mono text-[14px]')}
              />
              <Button kind="primary" type="submit" disabled={state.busy || key.trim().length < 8}>
                {state.busy ? <Spinner size={12} /> : 'Connect'}
              </Button>
            </form>
            {state.error && (
              <p role="alert" className="mt-2 text-[13px] leading-relaxed text-deny">
                {state.error}
              </p>
            )}
          </div>
        </li>
      </ol>
      <p className="mt-5 text-[12.5px] text-muted">{s.gives}. You pay {s.name} for what you use; local models stay free.</p>
    </div>
  );
}

export function ConnectSheet() {
  const step = useApp((s) => s.connect);
  const [last, setLast] = useState<ConnectStep>('pick');
  useEffect(() => {
    if (step) setLast(step);
  }, [step]);
  const at = step ?? last;
  const title = at === 'pick' ? 'Connect GPT or Claude' : at === 'openrouter' ? 'Sign in with OpenRouter' : `Connect ${SERVICES[at].name}`;
  return (
    <Dialog open={!!step} onClose={() => setState({ connect: null })} title={title}>
      {at !== 'pick' && (
        <button type="button" onClick={() => setState({ connect: 'pick' })} className="-mt-1 mb-4 flex items-center gap-1 text-[12.5px] text-muted hover:text-ink">
          <Glyph name="chevronLeft" size={13} /> All choices
        </button>
      )}
      {at === 'pick' && <Pick />}
      {at === 'openrouter' && (
        <>
          <SignIn key="sign-in" />
          <details className="mt-6 border-t border-line pt-4 text-[13.5px]">
            <summary className="cursor-pointer text-muted hover:text-ink">Use an OpenRouter key instead</summary>
            <div className="mt-4">
              <PasteKey id="openrouter" />
            </div>
          </details>
        </>
      )}
      {(at === 'openai' || at === 'anthropic') && <PasteKey key={at} id={at} />}
    </Dialog>
  );
}

