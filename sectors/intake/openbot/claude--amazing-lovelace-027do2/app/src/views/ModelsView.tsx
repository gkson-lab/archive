// Models: what runs on this PC and what it costs. The GPU check marks each local model as fitting, slow (split
// between the card and system memory) or too big; downloads show their progress; cloud models appear once a key is set.
import { useEffect, useState } from 'react';
import { api } from '../lib/api.ts';
import { cx } from '../lib/format.ts';
import { ask, fail, pullModel, refreshHealth, refreshModels, saveSetting, setState, toast, useApp } from '../lib/store.ts';
import { openUrl } from '../lib/tauri.ts';
import type { Hardware, ModelInfo, TailnetDevice } from '../lib/types.ts';
import { Glyph } from '../components/icons.tsx';
import { isTailnetUrl, TailnetDots } from '../components/Tailnet.tsx';
import { Button, IconButton, inputCls, Notice, rowsCls, Screen, Section, Spinner } from '../components/ui.tsx';
import { GUIDE_URL } from './SettingsView.tsx';

type Found = { device: TailnetDevice; url: string; version: string; models: number };

/** Where the models run: this PC's Ollama, or another PC's over Tailscale (a desktop with a bigger card, say). */
function OllamaAddress() {
  const health = useApp((s) => s.health);
  const remote = !!health?.ollama.remote;
  const [url, setUrl] = useState('');
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [found, setFound] = useState<Found[] | null>(null);
  const [looking, setLooking] = useState(false);
  const [lookNote, setLookNote] = useState<string | null>(null);

  const use = async (address: string) => {
    try {
      await saveSetting('ollama.url', address);
      await Promise.all([refreshHealth(), refreshModels()]);
      setResult(null);
      setFound(null);
      toast(address ? 'Models now run on that PC.' : 'Models now run on this PC.');
    } catch (e) {
      fail(e);
    }
  };
  const check = async () => {
    const address = url.trim();
    if (!address) return;
    setChecking(true);
    setResult(null);
    try {
      const r = await api<{ ok: boolean; version?: string; models?: number; error?: string }>('/ollama/test', { method: 'POST', json: { url: address } });
      setResult(r.ok ? { ok: true, text: `Ollama ${r.version} answers there, with ${r.models} ${r.models === 1 ? 'model' : 'models'}.` } : { ok: false, text: r.error ?? 'It didn’t answer.' });
    } catch (e) {
      setResult({ ok: false, text: (e as Error).message });
    } finally {
      setChecking(false);
    }
  };
  const look = async () => {
    setLooking(true);
    setLookNote(null);
    try {
      const r = await api<{ running: boolean; installed: boolean; found: Found[] }>('/tailscale/ollama');
      setFound(r.found);
      if (!r.installed) setLookNote('Tailscale isn’t installed on this PC.');
      else if (!r.running) setLookNote('Tailscale isn’t connected on this PC.');
      else if (!r.found.length) setLookNote('No device on your tailnet answered as Ollama. On the PC with the models, Ollama must listen beyond itself (OLLAMA_HOST=0.0.0.0). The guide shows how.');
    } catch (e) {
      fail(e);
    } finally {
      setLooking(false);
    }
  };

  return (
    <Section
      title="Where the models run"
      sub="This PC, or another PC on your tailnet with a bigger graphics card. Chats, memory and keys stay here either way; only the model’s work moves."
      actions={
        <Button size="sm" kind="ghost" icon="external" onClick={() => void openUrl(GUIDE_URL)} className="-mr-3">
          Setup guide
        </Button>
      }
    >
      <div>
        <div className="flex flex-wrap items-center gap-4 border-y border-line py-4">
          <span className="grid size-5 place-items-center text-accent-text">{remote && isTailnetUrl(health?.ollama.url) ? <TailnetDots size={18} /> : <Glyph name="models" size={19} />}</span>
          <div className="min-w-0 flex-1">
            <div className="text-[15px] font-medium">{remote ? 'Another PC' : 'This PC'}</div>
            <div className="truncate font-mono text-[12px] text-faint">{health?.ollama.url ?? '…'}</div>
          </div>
          {remote && (
            <Button size="sm" onClick={() => void use('')}>
              Use this PC
            </Button>
          )}
        </div>
        <div className="label mb-1 mt-6">Or another PC’s Ollama</div>
        <div className="flex flex-wrap items-end gap-2">
          <input className={cx(inputCls, 'mr-2 min-w-[240px] flex-1 font-mono text-[14px]')} value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void check()} placeholder="http://100.101.102.103:11434" aria-label="Ollama address" />
          <Button onClick={() => void check()} disabled={!url.trim() || checking}>
            {checking ? <Spinner /> : 'Check'}
          </Button>
          <Button kind="primary" onClick={() => void use(url.trim())} disabled={!result?.ok}>
            Use it
          </Button>
          <Button kind="ghost" onClick={() => void look()} disabled={looking}>
            {looking ? <Spinner /> : <TailnetDots size={14} active={false} />} Find on my tailnet
          </Button>
        </div>
        {result && <p className={cx('mt-3 text-[13px]', result.ok ? 'text-allow' : 'text-deny')}>{result.text}</p>}
        {lookNote && <p className="mt-3 text-[13px] text-muted">{lookNote}</p>}
        {found && found.length > 0 && (
          <div className={cx(rowsCls, 'mt-4')}>
            {found.map((f) => (
              <div key={f.url} className="flex flex-wrap items-center gap-3 py-3">
                <TailnetDots size={14} />
                <div className="min-w-0 flex-1">
                  <div className="text-[14px] font-medium">{f.device.name}</div>
                  <div className="font-mono text-[11.5px] text-faint">
                    {f.url} · Ollama {f.version} · {f.models} {f.models === 1 ? 'model' : 'models'}
                  </div>
                </div>
                <Button size="sm" onClick={() => void use(f.url)}>
                  Use it
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
    </Section>
  );
}

/** The GPU check, as the website shows it: a filled pill for where the model runs, then what that means. */
function Fit({ m }: { m: ModelInfo }) {
  if (!m.fit) return null;
  const f = m.fit;
  const pill = f.verdict === 'fits' ? { text: 'fits the card', cls: 'bg-allow-fill text-white' } : f.verdict === 'slow' ? { text: 'card + memory', cls: 'bg-ask-fill text-[#1a1404]' } : { text: 'won’t fit', cls: 'text-muted shadow-[inset_0_0_0_1px_var(--line-2)]' };
  const detail = f.verdict === 'fits' ? (f.tokensPerSec ? `about ${Math.round(f.tokensPerSec)} tokens a second` : null) : f.verdict === 'slow' ? `${Math.round(f.gpuShare * 100)}% on the card, slower` : `needs about ${f.needGb.toFixed(0)} GB`;
  return (
    <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
      <span className={cx('rounded-full px-2.5 py-1 font-mono text-[11.5px] leading-none', pill.cls)}>{pill.text}</span>
      {detail && <span className="font-mono text-[12px] text-muted">{detail}</span>}
    </span>
  );
}

function ModelRow({ m, isDefault }: { m: ModelInfo; isDefault: boolean }) {
  const pull = useApp((s) => s.pulls[m.id]);
  const pulling = !!pull && !pull.done;
  const pct = pull?.total ? Math.round((pull.completed / pull.total) * 100) : 0;
  const remove = async () => {
    if (!(await ask({ title: `Delete ${m.label}?`, text: `${m.label} is removed from Ollama on this PC${m.sizeGb ? `, freeing about ${m.sizeGb} GB` : ''}. You can download it again later.`, ok: 'Delete', danger: true }))) return;
    try {
      await api(`/models/${encodeURIComponent(m.id)}`, { method: 'DELETE' });
      await refreshModels();
    } catch (e) {
      fail(e);
    }
  };
  return (
    <div className="grid gap-x-6 gap-y-3 py-5 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_auto] sm:items-center">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="title text-[22px]">{m.label}</span>
          {isDefault && <span className="rounded-full bg-ink px-2 py-0.5 font-mono text-[11px] text-bg">default</span>}
        </div>
        <div className="mt-1 font-mono text-[11.5px] text-faint">{[m.local ? m.id : m.ref, m.sizeGb ? `${m.sizeGb} GB` : null, m.vision ? 'sees images' : null, m.thinks !== 'no' ? 'thinks' : null, !m.tools ? 'no tools' : null].filter(Boolean).join(' · ')}</div>
        {m.about && <div className="mt-1.5 text-[13px] leading-snug text-muted">{m.about}</div>}
        {pulling && (
          <div className="mt-3 flex items-center gap-3">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-line">
              <div className="h-full rounded-full bg-ink transition-[width] duration-300" style={{ width: `${pct}%` }} />
            </div>
            <span className="w-28 text-right font-mono text-[11px] text-muted">{pull!.total ? `${pct}% of ${(pull!.total / 1024 ** 3).toFixed(1)} GB` : pull!.status}</span>
          </div>
        )}
        {pull?.done && pull.error && <div className="mt-1.5 text-[12.5px] text-deny">{pull.error}</div>}
      </div>
      <div>{m.local ? <Fit m={m} /> : <span className="font-mono text-[12px] text-muted">{m.provider} · billed by them</span>}</div>
      <div className="flex items-center gap-2 sm:justify-end">
        {m.local && !m.ready && !pulling && (
          <Button size="sm" icon="download" onClick={() => pullModel(m.ref).catch(fail)} disabled={m.fit?.verdict === 'no'}>
            Download{m.sizeGb ? ` ${m.sizeGb} GB` : ''}
          </Button>
        )}
        {pulling && (
          <Button size="sm" kind="ghost" onClick={() => api(`/models/pull/${encodeURIComponent(m.id)}/cancel`, { method: 'POST' }).catch(fail)}>
            Cancel
          </Button>
        )}
        {m.ready && !isDefault && (
          <Button
            size="sm"
            onClick={async () => {
              try {
                await saveSetting('model.default', m.ref);
                await refreshModels();
                toast(`New chats start with ${m.label}.`);
              } catch (e) {
                fail(e);
              }
            }}
          >
            Make default
          </Button>
        )}
        {m.local && m.ready && <IconButton icon="trash" label={`Delete ${m.label}`} size={28} glyph={14} onClick={() => void remove()} />}
      </div>
    </div>
  );
}

export function ModelsView() {
  const models = useApp((s) => s.models);
  const health = useApp((s) => s.health);
  const [hw, setHw] = useState<{ hardware: Hardware | null; advice: { context: number; env: Record<string, string>; notes: string[] } | null } | null>(null);
  const [name, setName] = useState('');

  useEffect(() => {
    void api<typeof hw>('/hardware')
      .then(setHw)
      .catch(() => {});
    void refreshModels().catch(fail);
    void refreshHealth().catch(() => {});
  }, []);

  const local = models?.models.filter((m) => m.local) ?? [];
  const onPc = local.filter((m) => m.ready);
  const toGet = local.filter((m) => !m.ready);
  const cloud = models?.models.filter((m) => !m.local) ?? [];
  const def = models?.default;
  const g = hw?.hardware?.gpu;
  // One line of real facts about the machine the models run on, in place of stat cards.
  const facts = health?.ollama.remote
    ? [`models run on ${(() => { try { return new URL(health.ollama.url).hostname; } catch { return 'another PC'; } })()}`, health.ollama.version ? `Ollama ${health.ollama.version}` : null]
    : [g ? `${g.name} · ${g.vramGb.toFixed(0)} GB${g.unified ? ' shared' : ''}` : hw ? 'no graphics card found' : null, hw?.hardware ? `${hw.hardware.ramGb.toFixed(0)} GB memory` : null, health ? (health.ollama.reachable ? `Ollama ${health.ollama.version ?? ''}`.trim() : 'Ollama not running') : null];

  return (
    <Screen title="Models" meta={facts.filter(Boolean).join(' · ') || 'Models'} sub="Local models run on this PC through Ollama, so nothing leaves it. Cloud models need a key and send your chat to that service.">
      {health?.ollama.remote && (
        <div className="mb-4">
          <Notice>The models run on another PC, so this PC’s graphics card doesn’t limit them. Sizes and speeds depend on that PC.</Notice>
        </div>
      )}
      {health && !health.ollama.reachable && (
        <div className="mb-8">
          <Notice
            tone="warn"
            action={
              <Button size="sm" kind="primary" icon="external" onClick={() => void openUrl('https://ollama.com/download')}>
                Get Ollama
              </Button>
            }
          >
            Ollama runs the local models. Install it from ollama.com (Windows, Mac and Linux), or start it if it's installed, then come back here.
          </Notice>
        </div>
      )}
      {health?.ollama.warnings.map((w) => (
        <div key={w} className="mb-3">
          <Notice tone="warn">{w}</Notice>
        </div>
      ))}
      {hw?.advice?.notes.map((n) => (
        <div key={n} className="mb-3">
          <Notice>{n}</Notice>
        </div>
      ))}

      <OllamaAddress />

      <Section title={health?.ollama.remote ? 'Downloaded there' : 'On this PC'} sub={onPc.length ? undefined : 'Nothing downloaded yet. Qwen3 4B is a good first model: small, quick and good with tools.'}>
        {!models ? (
          <div className="flex items-center gap-2 border-y border-line py-6 text-[13.5px] text-muted">
            <Spinner /> Asking Ollama which models it has…
          </div>
        ) : onPc.length ? (
          <div className={rowsCls}>
            {onPc.map((m) => (
              <ModelRow key={m.ref} m={m} isDefault={m.ref === def} />
            ))}
          </div>
        ) : null}
      </Section>

      {toGet.length > 0 && (
        <Section title="Ready to download" sub="Picked and tuned for openbot. The check next to each one uses your card and memory.">
          <div className={rowsCls}>
            {toGet.map((m) => (
              <ModelRow key={m.ref} m={m} isDefault={m.ref === def} />
            ))}
          </div>
          <div className="mt-6 flex flex-wrap items-end gap-3">
            <input className={cx(inputCls, 'w-80 font-mono text-[14px]')} aria-label="Any Ollama model" value={name} onChange={(e) => setName(e.target.value)} placeholder="Any Ollama model, like mistral-small3.2" onKeyDown={(e) => e.key === 'Enter' && name.trim() && pullModel(name.trim()).then(() => setName(''), fail)} />
            <Button icon="download" disabled={!name.trim()} onClick={() => pullModel(name.trim()).then(() => setName(''), fail)}>
              Download
            </Button>
          </div>
        </Section>
      )}

      <Section
        title="Cloud"
        sub={cloud.length ? 'Your chat goes to the service you pick. Usage is billed by that service.' : undefined}
        actions={
          <Button size="sm" icon="plus" onClick={() => setState({ view: 'connectors' })}>
            Add a key
          </Button>
        }
      >
        {cloud.length ? (
          <div className={rowsCls}>
            {cloud.map((m) => (
              <ModelRow key={m.ref} m={m} isDefault={m.ref === def} />
            ))}
          </div>
        ) : (
          <p className="border-y border-line py-4 text-[13.5px] text-muted">Add an OpenAI, Anthropic or OpenRouter key in Connectors and their models show up here and in the model picker.</p>
        )}
        {models?.errors.map((e) => (
          <p key={e} className="mt-2 flex items-start gap-2 text-[12.5px] text-muted">
            <Glyph name="warning" size={14} className="mt-0.5 shrink-0 text-ask" />
            {e}
          </p>
        ))}
      </Section>
    </Screen>
  );
}
