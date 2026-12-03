// Settings: you, the look, how chats start, using openbot from your other devices over Tailscale, usage and about.
import { useEffect, useMemo, useState } from 'react';
import { encode } from 'uqr';
import { api } from '../lib/api.ts';
import { cx } from '../lib/format.ts';
import { ask, fail, refreshRemote, saveSetting, setState, toast, useApp } from '../lib/store.ts';
import { inTauri, openUrl, restartEngine, saveKey } from '../lib/tauri.ts';
import type { RemoteStatus, Settings, TailscaleStatus, Think } from '../lib/types.ts';
import { BotFace, PROTOTYPE } from '../components/BotFace.tsx';
import { TailnetDots, useBurst } from '../components/Tailnet.tsx';
import { Button, Dot, Field, inputCls, Notice, rowsCls, Screen, Section, Segmented, selectCls, Spinner, Switch, textareaCls, useCopy } from '../components/ui.tsx';

export const GUIDE_URL = 'https://github.com/gkson-lab/openbot/blob/main/guides/tailscale.md';
const REPO_URL = 'https://github.com/gkson-lab/openbot';

/** A text setting saved when you leave the field. */
function TextSetting({ k, label, hint, placeholder, area }: { k: 'user.name' | 'persona.custom'; label: string; hint?: string; placeholder?: string; area?: boolean }) {
  const saved = useApp((s) => s.settings[k]) ?? '';
  const [v, setV] = useState(saved);
  useEffect(() => setV(saved), [saved]);
  const save = () => {
    if (v.trim() === saved) return;
    saveSetting(k, v.trim()).catch(fail);
  };
  return (
    <Field label={label} hint={hint}>
      {area ? (
        <textarea className={cx(textareaCls, 'min-h-[90px]')} value={v} onChange={(e) => setV(e.target.value)} onBlur={save} placeholder={placeholder} maxLength={4000} />
      ) : (
        <input className={inputCls} value={v} onChange={(e) => setV(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && save()} placeholder={placeholder} maxLength={80} />
      )}
    </Field>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-8 gap-y-3 py-4">
      <div className="min-w-[220px] flex-1">
        <div className="text-[15px] font-medium">{label}</div>
        {hint && <div className="mt-0.5 max-w-[560px] text-[13px] leading-relaxed text-muted">{hint}</div>}
      </div>
      {children}
    </div>
  );
}

/** A QR code drawn as one SVG path. */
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
      <Section title="Use openbot from your other devices" sub="This device reaches openbot on your PC over your tailnet. Remote access is switched on and off on that PC.">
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
            <TailnetDots size={16} className="text-accent-text" /> Connected over Tailscale.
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
    <Section
      title="Use openbot from your other devices"
      sub="Open openbot on your phone or laptop through Tailscale, a private network between your own devices. Nothing is opened to your home network or the internet."
      actions={
        <Button size="sm" kind="ghost" icon="external" onClick={() => void openUrl(GUIDE_URL)} className="-mr-3">
          Setup guide
        </Button>
      }
    >
      <div className={rowsCls}>
        <Row label="Let my other devices use openbot" hint="Listens on this PC’s Tailscale address only. Each device pairs once with the access key.">
          {busy ? <Spinner /> : <Switch on={!!remote?.enabled} onChange={(v) => void toggle(v)} label="Let my other devices use openbot" />}
        </Row>

        <Row label="Tailscale on this PC" hint={ts?.running && ts.self ? `Connected as ${ts.self.name}${ts.tailnet ? ` on ${ts.tailnet}` : ''}, with ${ts.peers.length} other ${ts.peers.length === 1 ? 'device' : 'devices'}.` : undefined}>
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
                        <TailnetDots key={burst} size={56} className="text-accent-text" />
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
                    <div className="label mb-2">Open this on your phone or laptop</div>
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

interface Usage {
  model: string;
  provider: string;
  input: number;
  output: number;
  calls: number;
}

function UsageTable() {
  const [rows, setRows] = useState<Usage[] | null>(null);
  useEffect(() => {
    void api<Usage[]>('/usage?days=30')
      .then(setRows)
      .catch(() => setRows([]));
  }, []);
  const n = (x: number) => x.toLocaleString('en-US');
  return (
    <Section title="Usage" sub="The last 30 days. Cloud services bill by these tokens; local models cost nothing but power.">
      {!rows ? (
        <p className="flex items-center gap-2 border-y border-line py-4 text-[13.5px] text-muted">
          <Spinner /> Adding up the last 30 days…
        </p>
      ) : rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13.5px]">
            <thead>
              <tr className="border-y border-line font-mono text-[11.5px] text-muted">
                <th className="py-2.5 pr-4 font-normal">Model</th>
                <th className="px-4 py-2.5 text-right font-normal">Answers</th>
                <th className="px-4 py-2.5 text-right font-normal">Tokens read</th>
                <th className="py-2.5 pl-4 text-right font-normal">Tokens written</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line border-b border-line">
              {rows.map((r) => (
                <tr key={`${r.provider}/${r.model}`}>
                  <td className="py-3 pr-4">
                    <span className="font-medium">{r.model}</span>
                    <span className="ml-2 font-mono text-[11.5px] text-faint">{r.provider === 'ollama' ? 'local' : r.provider}</span>
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-[12.5px]">{n(r.calls)}</td>
                  <td className="px-4 py-3 text-right font-mono text-[12.5px]">{n(r.input)}</td>
                  <td className="py-3 pl-4 text-right font-mono text-[12.5px]">{n(r.output)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="border-y border-line py-4 text-[13.5px] text-muted">No answers in the last 30 days yet. Each answer’s tokens show up here.</p>
      )}
    </Section>
  );
}

export function SettingsView() {
  const s = useApp((st) => st.settings);
  const roles = useApp((st) => st.roles);
  const version = useApp((st) => st.health?.version);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => void saveSetting(k, v).catch(fail);

  return (
    <Screen title="Settings" meta={`openbot ${version ?? ''} · kept on this PC`.replace('  ', ' ')} sub="Who you are, how openbot looks, how chats start, and your other devices.">
      <Section title="You">
        <div className="max-w-md">
          <TextSetting k="user.name" label="What should openbot call you?" placeholder="Your name" hint="Used in greetings and given to the agents, so they can address you." />
        </div>
      </Section>

      <Section title="Look">
        <div className={rowsCls}>
          <Row label="Theme">
            <Segmented
              label="Theme"
              value={s.theme ?? 'dark'}
              options={[
                { value: 'dark', label: 'Dark' },
                { value: 'light', label: 'Light' },
                { value: 'system', label: 'Match system' },
              ]}
              onChange={(v) => set('theme', v)}
            />
          </Row>
          <Row label="Reduce motion" hint="Stops the breathing, the sliding and the dots lighting up. The system’s own setting is followed either way.">
            <Switch on={!!s['motion.reduced']} onChange={(v) => set('motion.reduced', v)} label="Reduce motion" />
          </Row>
        </div>
      </Section>

      <Section title="Chats">
        <div className={rowsCls}>
          <Row label="New chats start with" hint="You can switch agents in any chat, or bring one in with @name.">
            <select className={cx(selectCls, 'w-56')} value={s['role.default'] ?? 'openbot'} onChange={(e) => set('role.default', e.target.value)} aria-label="Default agent">
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Think" hint="How long models that reason may think before answering. Longer is better for hard questions, and slower.">
            <Segmented
              label="Think"
              value={(s.think ?? 'off') as Think}
              options={[
                { value: 'off', label: 'Off' },
                { value: 'low', label: 'Low' },
                { value: 'medium', label: 'Medium' },
                { value: 'high', label: 'High' },
              ]}
              onChange={(v) => set('think', v)}
            />
          </Row>
          <Row label="Fun may swear" hint="The Fun personality keeps it clean unless this is on.">
            <Switch on={!!s.profanity} onChange={(v) => set('profanity', v)} label="Fun may swear" />
          </Row>
        </div>
        <div className="mt-8">
          <TextSetting k="persona.custom" area label="Your own personality" placeholder="Talk like a ship’s captain. Short sentences. End with a nautical pun." hint="Pick “Custom” in the personality menu to use it. It sets the tone only; the agent’s job stays the same." />
        </div>
      </Section>

      <RemoteAccess />

      <UsageTable />

      <Section title="About">
        <div className={rowsCls}>
          <Row label="openbot" hint="Open source under the MIT license. Your chats, memory and keys stay on this PC.">
            <span className="font-mono text-[12.5px] text-muted">{version ? `version ${version}` : ''}</span>
            <Button size="sm" kind="ghost" icon="external" onClick={() => void openUrl(REPO_URL)}>
              Source code
            </Button>
          </Row>
          {inTauri && (
            <Row label="Restart the engine" hint="If answers stop or a connector hangs. Chats that are answering stop.">
              <Button
                size="sm"
                icon="power"
                onClick={async () => {
                  try {
                    await restartEngine();
                    toast('The engine is restarting.');
                  } catch (e) {
                    fail(e);
                  }
                }}
              >
                Restart
              </Button>
            </Row>
          )}
          {s['secret.unlocked'] && (
            <Row label="Prototype" hint="You found the secret look. Give it to an agent in Agents, Look.">
              <BotFace look={PROTOTYPE} size={32} />
            </Row>
          )}
        </div>
        <p className="mt-4 text-[12.5px] text-muted">Not made by or affiliated with Ollama, Tailscale, OpenAI, Anthropic or xAI.</p>
      </Section>
    </Screen>
  );
}
