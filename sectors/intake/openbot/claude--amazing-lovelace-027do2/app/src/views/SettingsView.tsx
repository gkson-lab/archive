// Settings: you, the look, how chats start, usage and about. Remote access has its own screen, Phone & other PCs.
import { useEffect, useState } from 'react';
import { api } from '../lib/api.ts';
import { cx } from '../lib/format.ts';
import { fail, saveSetting, toast, useApp } from '../lib/store.ts';
import { inTauri, openUrl, restartEngine } from '../lib/tauri.ts';
import type { Settings, Think } from '../lib/types.ts';
import { BotFace, PROTOTYPE } from '../components/BotFace.tsx';
import { checkForUpdate } from '../components/UpdateDialog.tsx';
import { Button, Field, inputCls, rowsCls, Screen, Section, Segmented, selectCls, Spinner, Switch, textareaCls } from '../components/ui.tsx';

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

export function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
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
  const viaTailnet = useApp((st) => !!st.health?.viaTailnet);
  const roles = useApp((st) => st.roles);
  const version = useApp((st) => st.health?.version);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => void saveSetting(k, v).catch(fail);

  return (
    <Screen title="Settings" meta={`openbot ${version ?? ''} · kept on this PC`.replace('  ', ' ')} sub="Who you are, how openbot looks and how chats start. Your phone and other PCs have their own screen in the rail.">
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

      <UsageTable />

      <Section title="About">
        <div className={rowsCls}>
          <Row label="openbot" hint="Open source under the MIT license. Your chats, memory and keys stay on this PC.">
            <span className="font-mono text-[12.5px] text-muted">{version ? `version ${version}` : ''}</span>
            <Button size="sm" kind="ghost" icon="external" onClick={() => void openUrl(REPO_URL)}>
              Source code
            </Button>
          </Row>
          {!viaTailnet && (
            <Row label="Updates" hint="When openbot opens, it looks on GitHub for a newer version and asks before updating.">
              <Switch on={s['update.check'] !== false} onChange={(v) => set('update.check', v)} label="Check for updates when openbot opens" />
              <Button size="sm" icon="retry" onClick={() => void checkForUpdate(false)}>
                Check now
              </Button>
            </Row>
          )}
          <Row label="Crash reports" hint="When something breaks, send the error and where it happened so it can be fixed. Never your chats, prompts, files or keys.">
            <Switch on={s['crash.reports'] !== false} onChange={(v) => set('crash.reports', v)} label="Send crash reports" />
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
