// Phone & other PCs: using openbot from your phone or laptop over Tailscale. The three steps and the switch come
// first, then the pairing code, then the full guide, bundled into the app so it reads the same offline.
import { useEffect, useMemo, useState } from 'react';
import { encode } from 'uqr';
import guide from '../../../guides/tailscale.md?raw';
import { api } from '../lib/api.ts';
import { cx } from '../lib/format.ts';
import { ask, fail, refreshRemote, saveSetting, setState, toast, useApp } from '../lib/store.ts';
import { openUrl, saveKey } from '../lib/tauri.ts';
import type { RemoteStatus, TailscaleStatus } from '../lib/types.ts';
import { Markdown } from '../components/Markdown.tsx';
import { TailnetDots, useBurst } from '../components/Tailnet.tsx';
import { Button, Dot, inputCls, Notice, rowsCls, Screen, Section, Spinner, Switch, useCopy } from '../components/ui.tsx';
import { Row } from './SettingsView.tsx';

/** The guide without its title and contents list (the app shows its own), from the first step on. */
const GUIDE = guide.slice(guide.indexOf('\n## ') + 1);

function QrCode({ text, size = 176 }: { text: string; size?: number }) {
  const path = useMemo(() => {
    const { data } = encode(text, { ecc: 'M', border: 2 });
    let d = '';
    data.forEach((row, y) => row.forEach((on, x) => on && (d += `M${x} ${y}h1v1h-1z`)));
    return { d, n: data.length };
  }, [text]);
  return (
    <svg width={size} height={size} viewBox={`0 0 ${path.n} ${path.n}`} shapeRendering="crispEdges" className="rounded-[10px] bg-white" role="img" aria-label="Pairing code">
      <path d={path.d} fill="#0b0c10" />
    </svg>
  );
}

function CopyField({ value, mono = true, secret }: { value: string; mono?: boolean; secret?: boolean }) {
  const [copied, copy] = useCopy();
  const [shown, setShown] = useState(!secret);
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <code className={cx('min-w-0 flex-1 truncate rounded-[10px] bg-surface-2 px-3.5 py-2 text-[12.5px]', mono && 'font-mono')}>{shown ? value : '•'.repeat(24)}</code>
      {secret && (
        <Button size="sm" kind="ghost" onClick={() => setShown(!shown)}>
          {shown ? 'Hide' : 'Show'}
        </Button>
      )}
      <Button size="sm" icon={copied ? 'check' : 'copy'} onClick={() => copy(value)}>
        {copied ? 'Copied' : 'Copy'}
      </Button>
    </div>
  );
}

/** Use openbot from your other devices: the switch, the addresses, the pairing code and the key. */
function RemoteAccess() {
  const remote = useApp((s) => s.remote);
  const viaTailnet = useApp((s) => !!s.health?.viaTailnet);
  const [ts, setTs] = useState<TailscaleStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [pairing, setPairing] = useState(false);
  const port = useApp((s) => s.settings['remote.port']);
  const [portText, setPortText] = useState(String(port ?? 4848));
  const burst = useBurst(!!remote?.listening);

  useEffect(() => {
    if (viaTailnet) return;
    void refreshRemote().catch(fail);
    void api<TailscaleStatus>('/tailscale')
      .then(setTs)
      .catch(() => {});
  }, [viaTailnet]);

  if (viaTailnet)
    return (
      <Section title="This device" sub="This device reaches openbot on your PC over your tailnet. Remote access is switched on and off on that PC.">
        <Notice
          action={
            <Button
              size="sm"
              onClick={async () => {
                if (!(await ask({ title: 'Forget this device’s key?', text: 'This device stops reaching openbot until you pair it again.', ok: 'Forget it', danger: true }))) return;
                saveKey(null);
                location.reload();
              }}
            >
              Forget this device
            </Button>
          }
        >
          <span className="inline-flex items-center gap-2">
            <TailnetDots size={16} className="text-sky" /> Connected over Tailscale.
          </span>
        </Notice>
      </Section>
    );

  const toggle = async (on: boolean) => {
    setBusy(true);
    try {
      await saveSetting('remote.enabled', on);
      await refreshRemote();
      const r = (await api<RemoteStatus>('/remote')) as RemoteStatus;
      if (on && r.listening) toast('Your other devices can open openbot now.');
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const newKey = async () => {
    if (!(await ask({ title: 'Make a new access key?', text: 'Every device paired with the old key is shut out and has to pair again.', ok: 'New key', danger: true }))) return;
    try {
      setState({ remote: await api<RemoteStatus>('/remote/key', { method: 'POST' }) });
      toast('New key made. Pair your devices again.');
    } catch (e) {
      fail(e);
    }
  };

  const savePort = async () => {
    const n = Number(portText);
    if (!Number.isInteger(n) || n < 1024 || n > 65535) {
      toast('Pick a port from 1024 to 65535.', 'error');
      setPortText(String(port ?? 4848));
      return;
    }
    if (n === (port ?? 4848)) return;
    try {
      await saveSetting('remote.port', n);
      await refreshRemote();
    } catch (e) {
      fail(e);
    }
  };

  const url = remote?.urls[0];
  const pairUrl = url && remote?.key ? `${url}/#key=${remote.key}` : null;

  return (
    <Section title="Remote access" sub="Listens on this PC’s Tailscale address only. Nothing is opened to your home network or the internet.">
      <div className={rowsCls}>
        <Row label="1. Tailscale on this PC" hint={ts?.running && ts.self ? `Connected as ${ts.self.name}${ts.tailnet ? ` on ${ts.tailnet}` : ''}, with ${ts.peers.length} other ${ts.peers.length === 1 ? 'device' : 'devices'}.` : undefined}>
          {!ts ? (
            <Spinner />
          ) : ts.running ? (
            <span className="inline-flex items-center gap-2 text-[13px] text-allow">
              <Dot tone="ok" /> Connected
            </span>
          ) : (
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-2 text-[13px] text-muted">
                <Dot tone={ts.installed ? 'warn' : 'off'} /> {ts.installed ? (ts.state === 'NeedsLogin' ? 'Needs you to sign in' : 'Not connected') : 'Not installed'}
              </span>
              {!ts.installed && (
                <Button size="sm" kind="primary" icon="external" onClick={() => void openUrl('https://tailscale.com/download')}>
                  Get Tailscale
                </Button>
              )}
            </div>
          )}
        </Row>

        <Row label="2. Let my other devices use openbot" hint="Then scan the pairing code with your phone’s camera. Each device pairs once.">
          {busy ? <Spinner /> : <Switch on={!!remote?.enabled} onChange={(v) => void toggle(v)} label="Let my other devices use openbot" />}
        </Row>

        {remote?.enabled && (
          <div className="py-6">
            {remote.error && (
              <div className="mb-3">
                <Notice tone="warn">{remote.error} openbot tries again every 20 seconds.</Notice>
              </div>
            )}
            {!remote.pages && (
              <div className="mb-3">
                <Notice tone="warn">This openbot was built without its app pages, so other devices get only an error page. Use an installer from the releases page.</Notice>
              </div>
            )}
            {remote.listening && url && (
              <div className="flex flex-wrap gap-8">
                <div className="flex flex-col items-center gap-3">
                  <div className="relative grid size-[192px] place-items-center rounded-card bg-surface shadow-[inset_0_0_0_1px_var(--line)]">
                    {pairing && pairUrl ? (
                      <QrCode text={pairUrl} />
                    ) : (
                      <div className="flex flex-col items-center gap-3 px-4 text-center">
                        <TailnetDots key={burst} size={56} className="text-sky" />
                        <Button size="sm" onClick={() => setPairing(true)} disabled={!pairUrl}>
                          Show the pairing code
                        </Button>
                      </div>
                    )}
                  </div>
                  {pairing && (
                    <button type="button" className="text-[12.5px] text-muted hover:text-ink" onClick={() => setPairing(false)}>
                      Hide the code
                    </button>
                  )}
                </div>
                <div className="min-w-[260px] flex-1 space-y-5">
                  <div>
                    <div className="label mb-2">3. Open this on your phone or laptop</div>
                    <div className="space-y-1.5">
                      {remote.urls.map((u) => (
                        <CopyField key={u} value={u} />
                      ))}
                    </div>
                  </div>
                  {remote.key && (
                    <div>
                      <div className="label mb-2">Access key</div>
                      <CopyField value={remote.key} secret />
                      <p className="mt-2 text-[12.5px] leading-relaxed text-muted">Scanning the code pairs a device without typing. Anyone with the key and access to your tailnet can use openbot, so keep it to yourself.</p>
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" kind="ghost" icon="retry" onClick={() => void newKey()} className="-ml-3">
                      New key
                    </Button>
                  </div>
                </div>
              </div>
            )}
            {!remote.listening && !remote.error && (
              <p className="flex items-center gap-2 text-[13.5px] text-muted">
                <Spinner /> Starting to listen on this PC’s Tailscale address…
              </p>
            )}
          </div>
        )}

        <Row label="Port" hint="Change it only if another program uses 4848.">
          <input className={cx(inputCls, 'w-24 font-mono text-[14px]')} value={portText} onChange={(e) => setPortText(e.target.value.replace(/\D/g, ''))} onBlur={() => void savePort()} onKeyDown={(e) => e.key === 'Enter' && void savePort()} inputMode="numeric" aria-label="Port" />
        </Row>
      </div>
    </Section>
  );
}


export function RemoteView() {
  return (
    <Screen title="Phone & other PCs" sub="Use openbot from your phone or laptop through Tailscale, a free private network between your own devices. Chats, memory and keys stay on this PC.">
      <RemoteAccess />
      <Section title="The guide" sub="Every step, with what to do when something doesn’t work.">
        <div className="border-t border-line pt-6">
          <Markdown text={GUIDE} className="text-[15px] leading-relaxed" />
        </div>
      </Section>
    </Screen>
  );
}
