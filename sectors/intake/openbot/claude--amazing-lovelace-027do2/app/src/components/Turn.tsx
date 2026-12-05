// One turn of a chat, laid out like the website's demo window: the person's message in a bubble, then the agent's
// work in a hairline block ("Thought for 6 s · 3 steps", numbered steps), the sources as small cards, and the answer.
// A step that needs permission shows as an approval card naming exactly what will run.
import { memo, useEffect, useRef, useState, type Ref } from 'react';
import { api, fileUrl } from '../lib/api.ts';
import { bytes, codeSpans, count, cx, domain, modelLabel, seconds, tense } from '../lib/format.ts';
import { fail, roleById, setState, toast, useApp } from '../lib/store.ts';
import { openUrl } from '../lib/tauri.ts';
import type { Approval, Message, Source } from '../lib/types.ts';
import type { Item, TurnView } from '../lib/turns.ts';
import { BotFace } from './BotFace.tsx';
import { OPENBOT_LOOK } from '../lib/look.ts';
import { Glyph } from './icons.tsx';
import { Markdown } from './Markdown.tsx';
import { Button, IconButton, Spinner, useCopy } from './ui.tsx';

function Inline({ text }: { text: string }) {
  return (
    <>
      {codeSpans(text).map((p, i) =>
        p.code ? (
          <code key={i} className="rounded-chip bg-surface-2 px-1 font-mono text-[0.9em] text-ink">
            {p.text}
          </code>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  );
}

/** The person's message, with @agent mentions picked out. */
function Mentions({ text }: { text: string }) {
  const roles = useApp((s) => s.roles);
  const parts = text.split(/(@[a-z][a-z0-9-]{0,31}\b)/gi);
  return (
    <>
      {parts.map((p, i) =>
        i % 2 === 1 && (i === 1 ? !parts[0] || /\s$/.test(parts[0]) : /\s$/.test(parts[i - 1]!)) && roles.some((r) => r.id === p.slice(1).toLowerCase()) ? (
          <span key={i} className="font-medium text-accent-text">
            {p}
          </span>
        ) : (
          p
        ),
      )}
    </>
  );
}

function UserMessage({ m, onEdit }: { m: Message; onEdit?: () => void }) {
  const [copied, copy] = useCopy();
  const atts = m.meta.attachments ?? [];
  const pending = m.id < 0;
  return (
    <div className="group flex flex-col items-end">
      {atts.length > 0 && (
        <div className="mb-2 flex max-w-[85%] flex-wrap justify-end gap-2">
          {atts.map((a) =>
            a.kind === 'image' && a.id > 0 ? (
              <button key={a.id} type="button" onClick={() => void openUrl(fileUrl(a.id))} className="overflow-hidden rounded-[14px]" title={a.name}>
                <img src={fileUrl(a.id)} alt={a.name} height={128} className="h-32 max-w-[260px] object-cover" loading="lazy" />
              </button>
            ) : (
              <div key={`${a.id}-${a.name}`} className="flex h-11 items-center gap-2.5 rounded-[12px] bg-surface-2 px-3.5" title={a.name}>
                <Glyph name={a.kind === 'image' ? 'image' : 'file'} size={16} className="text-muted" />
                <span className="max-w-[180px] truncate text-[13px]">{a.name}</span>
                {a.size > 0 && <span className="font-mono text-[11px] text-faint">{bytes(a.size)}</span>}
              </div>
            ),
          )}
        </div>
      )}
      {m.content && (
        <div className={cx('max-w-[80%] whitespace-pre-wrap break-words rounded-[20px_20px_6px_20px] bg-surface-2 px-[18px] py-3 text-[15.5px] leading-relaxed', pending && 'opacity-70')}>
          <Mentions text={m.content} />
        </div>
      )}
      <div className="mt-1 flex h-7 items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
        {m.meta.deepSearch && <span className="label mr-1.5 text-[11px]">DeepSearch</span>}
        {m.meta.think && m.meta.think !== 'off' && <span className="label mr-1.5 text-[11px]">Think · {m.meta.think}</span>}
        {m.content && <IconButton icon={copied ? 'check' : 'copy'} label="Copy" size={28} glyph={14} onClick={() => copy(m.content)} />}
        {onEdit && !pending && <IconButton icon="edit" label="Edit and send again" size={28} glyph={14} onClick={onEdit} />}
      </div>
    </div>
  );
}

/** How a step ended, in words after it; a step that went fine needs no mark. */
function Outcome({ status }: { status: 'running' | 'waiting' | 'ok' | 'fail' | 'denied' }) {
  if (status === 'running') return <Spinner size={11} className="ml-2 inline-block align-[-1px] text-muted" />;
  if (status === 'waiting') return <span className="ml-2 text-ask">waiting for you</span>;
  if (status === 'denied') return <span className="ml-2 text-deny">declined</span>;
  if (status === 'fail') return <span className="ml-2 text-deny">failed</span>;
  return null;
}

function Thought({ it }: { it: Extract<Item, { kind: 'thought' }> }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (it.live && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [it.text, it.live]);
  const show = it.live || open;
  return (
    <div>
      <button type="button" onClick={() => setOpen((o) => !o)} disabled={it.live} aria-expanded={show} className="flex items-center gap-1.5 text-left text-ink/90 enabled:hover:text-ink">
        {it.live ? 'Thinking' : it.ms ? `Thought for ${seconds(it.ms)}` : 'Thought'}
        {!it.live && <Glyph name={show ? 'chevronDown' : 'chevronRight'} size={13} className="text-faint" />}
      </button>
      {show && <ThoughtText boxRef={box} text={it.text} live={it.live} />}
    </div>
  );
}

function ThoughtText({ text, live, boxRef }: { text: string; live: boolean; boxRef?: Ref<HTMLDivElement> }) {
  return (
    <div ref={boxRef} className={cx('mt-2 overflow-y-auto whitespace-pre-wrap break-words font-mono text-[12px] leading-relaxed text-muted', live ? 'max-h-40' : 'max-h-96')}>
      {text.trim()}
    </div>
  );
}

function StepLine({ it, turnAgent }: { it: Extract<Item, { kind: 'step' }>; turnAgent: string | null }) {
  const [open, setOpen] = useState(false);
  const role = roleById(it.agent);
  const other = it.agent && it.agent !== turnAgent;
  return (
    <div>
      <button type="button" onClick={() => it.preview && setOpen((o) => !o)} aria-expanded={it.preview ? open : undefined} className={cx('flex w-full items-start gap-2 text-left', it.preview ? 'cursor-pointer' : 'cursor-default')}>
        {other && role && <BotFace look={role.look} size={18} className="mt-0.5 shrink-0" title={role.name} />}
        <span className={cx('min-w-0 flex-1 break-words', it.status === 'fail' || it.status === 'denied' ? 'text-muted' : 'text-ink/90')}>
          <Inline text={tense(it.summary, it.status)} />
          <Outcome status={it.status} />
        </span>
        {it.preview && <Glyph name={open ? 'chevronDown' : 'chevronRight'} size={13} className="mt-1 shrink-0 text-faint" />}
      </button>
      {open && it.preview && <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-[12px] bg-bg px-3.5 py-2.5 font-mono text-[11.5px] leading-relaxed text-muted">{it.preview}</pre>}
    </div>
  );
}

export function WorkItem({ it, turnAgent, running }: { it: Item; turnAgent: string | null; running: boolean }) {
  if (it.kind === 'thought') return <Thought it={it} />;
  if (it.kind === 'step') return <StepLine it={it} turnAgent={turnAgent} />;
  if (it.kind === 'text')
    return (
      <div className="text-ink/90">
        <Markdown text={it.text} />
      </div>
    );
  if (it.kind === 'delegate') {
    const role = roleById(it.agent);
    const live = it.status === 'running' && running;
    return (
      <div className="flex items-start gap-2.5">
        <BotFace look={role?.look ?? OPENBOT_LOOK} size={20} className="shrink-0" />
        <div className="min-w-0 flex-1">
          <div>
            <span className="font-medium text-ink">{role?.name ?? it.agent}</span>
            <span className="text-muted">{live ? ' is working on it' : it.status === 'ok' ? ' answered' : ' stopped'}</span>
            {live && <Spinner size={11} className="ml-2 inline-block align-[-1px] text-muted" />}
          </div>
          {it.task && <div className="line-clamp-2 text-muted">{it.task}</div>}
          {it.preview && live && <div className="mt-1 line-clamp-2 font-mono text-[11.5px] text-faint">{it.preview.slice(-220)}</div>}
        </div>
      </div>
    );
  }
  return (
    <div className="min-w-0">
      {it.url ? (
        <button type="button" onClick={() => void openUrl(it.url!)} className={cx('text-left hover:underline', it.ok ? 'text-ink/90' : 'text-muted')}>
          {it.what === 'read' ? `Read ${domain(it.url)}` : it.text}
        </button>
      ) : (
        <span className={it.ok ? 'text-ink/90' : 'text-muted'}>{it.text}</span>
      )}
      {it.detail && <span className="ml-1.5 text-muted">· {it.detail}</span>}
      {!it.ok && <Outcome status="fail" />}
    </div>
  );
}

function capabilityWords(a: Approval): string {
  const c = a.capability;
  if (c === 'shell') return 'run a command';
  if (c === 'files') return a.tool.startsWith('read') || a.tool.startsWith('list') || a.tool.startsWith('search') ? 'read your files' : 'change your files';
  if (c === 'web') return 'use the web';
  if (c === 'memory') return 'save a memory';
  if (c.startsWith('connector:')) return `use ${c.slice(10)}`;
  return `use ${c}`;
}

function approvalDetail(a: Approval): string {
  const args = (a.args ?? {}) as Record<string, unknown>;
  const s = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2));
  if (a.tool === 'run_command') return `$ ${s(args.command)}${args.cwd ? `\n  in ${s(args.cwd)}` : ''}`;
  if (a.tool === 'write_file') return `${s(args.path)}\n\n${s(args.content ?? '').slice(0, 1200)}`;
  if (a.tool === 'edit_file') return `${s(args.path)}\n\n- ${s(args.find ?? '').slice(0, 500)}\n+ ${s(args.replace ?? '').slice(0, 500)}`;
  if (a.tool === 'memory_save') return s(args.fact);
  if (a.tool === 'web_fetch') return s(args.url);
  if (a.tool === 'web_search') return s(args.query);
  return JSON.stringify(args, null, 2).slice(0, 1500);
}

function ApprovalCard({ a }: { a: Approval }) {
  const role = roleById(a.agent);
  const [busy, setBusy] = useState(false);
  const decide = async (decision: 'allow' | 'always' | 'deny') => {
    setBusy(true);
    try {
      await api(`/approvals/${a.id}`, { method: 'POST', json: { decision } });
      if (decision === 'always') toast(`${role?.name ?? a.agent} may now ${capabilityWords(a)} without asking. Change it in Agents.`);
    } catch (e) {
      setBusy(false);
      fail(e);
    }
  };
  return (
    <div className="rise rounded-card bg-surface p-5 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ask)_55%,transparent)]">
      <div className="flex items-center gap-3">
        <BotFace look={role?.look ?? OPENBOT_LOOK} size={28} />
        <p className="title text-[18px]">
          {role?.name ?? a.agent} wants to {capabilityWords(a)}
        </p>
      </div>
      <pre className="mt-4 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-[12px] bg-bg px-4 py-3 font-mono text-[12.5px] leading-relaxed">{approvalDetail(a)}</pre>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button kind="primary" disabled={busy} onClick={() => void decide('allow')}>
          Allow once
        </Button>
        <Button disabled={busy} onClick={() => void decide('always')}>
          Always allow for {role?.name ?? a.agent}
        </Button>
        <Button kind="danger" disabled={busy} onClick={() => void decide('deny')}>
          Deny
        </Button>
      </div>
    </div>
  );
}

/** The pages an answer cites: one line of sites here; the side panel lists them in full. */
function Sources({ sources }: { sources: Source[] }) {
  const sites = [...new Set(sources.map((s) => domain(s.url)))];
  return (
    <button
      type="button"
      onClick={() => setState({ panel: 'sources' })}
      className="mb-5 flex max-w-full items-center gap-2 rounded-[10px] px-3 py-2 text-left text-[13px] text-muted shadow-[inset_0_0_0_1px_var(--line)] transition-colors hover:text-ink hover:shadow-[inset_0_0_0_1px_var(--line-2)]"
    >
      <Glyph name="globe" size={14} className="shrink-0 text-sky" />
      <span className="shrink-0 font-medium text-ink">{count(sources.length, 'source')}</span>
      <span className="min-w-0 truncate">{sites.slice(0, 4).join(' · ')}{sites.length > 4 ? ` · ${sites.length - 4} more` : ''}</span>
    </button>
  );
}

/** One source as a row in the side panel: number and site, then the title. */
export function SourceRow({ s }: { s: Source }) {
  return (
    <button type="button" onClick={() => void openUrl(s.url)} className="grid w-full gap-0.5 rounded-[10px] px-3 py-2 text-left transition-colors hover:bg-surface-2" title={s.url}>
      <span className="truncate font-mono text-[11px] text-sky">
        [{s.n}] {domain(s.url)}
      </span>
      <span className="line-clamp-2 text-[13px] leading-snug text-ink">{s.title || domain(s.url)}</span>
    </button>
  );
}

/** The agent's work: a hairline block that reads "Thought for 6 s · 3 steps" and opens to the numbered steps. */
function Work({ t }: { t: TurnView }) {
  const [open, setOpen] = useState(t.running);
  useEffect(() => setOpen(t.running), [t.running]);
  if (!t.items.length) return null;
  const thoughts = t.items.filter((x): x is Extract<Item, { kind: 'thought' }> => x.kind === 'thought');
  const ms = thoughts.reduce((n, x) => n + x.ms, 0);
  const steps = t.items.filter((x) => x.kind === 'step' || x.kind === 'delegate' || x.kind === 'search').length;
  const onlyThought = !steps && thoughts.length === 1 && t.items.length === 1;
  const summary = [ms ? `Thought for ${seconds(ms)}` : thoughts.length ? 'Thought' : null, steps ? count(steps, 'step') : null].filter(Boolean).join(' · ');
  const busy = t.running && (t.thinking || !t.answer);
  const live = onlyThought && thoughts[0]!.live;
  return (
    <div className="mb-5 rounded-card px-4 shadow-[inset_0_0_0_1px_var(--line)]">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open || live} className="flex w-full items-center gap-2.5 py-3 text-left text-[14px] text-muted transition-colors hover:text-ink">
        {busy ? <span className="breathe size-2 shrink-0 rounded-full bg-accent-text" aria-hidden /> : <Glyph name={open ? 'chevronDown' : 'chevronRight'} size={14} className="shrink-0" />}
        <span className="min-w-0 flex-1 truncate">{t.running ? (t.thinking ? 'Thinking' : busy ? 'Working' : summary) : summary}</span>
      </button>
      {onlyThought
        ? (open || live) && (
            <div className="pb-4">
              <ThoughtText text={thoughts[0]!.text} live={live} />
            </div>
          )
        : open && (
            <ol className="grid gap-2 pb-4 text-[14px] leading-relaxed">
              {t.items.map((it, i) => (
                <li key={i} className="flex gap-3" style={{ paddingLeft: it.depth * 18 }}>
                  <span className="w-5 shrink-0 pt-[3px] text-right font-mono text-[11px] text-faint">{i + 1}.</span>
                  <div className="min-w-0 flex-1">
                    <WorkItem it={it} turnAgent={t.agent} running={t.running} />
                  </div>
                </li>
              ))}
            </ol>
          )}
    </div>
  );
}

function Answer({ t, last, onRetry }: { t: TurnView; last: boolean; onRetry?: () => void }) {
  const role = useApp((s) => s.roles.find((r) => r.id === t.agent));
  const models = useApp((s) => s.models);
  const [copied, copy] = useCopy();
  const waitingForWords = t.running && !t.answer && !t.thinking && !t.items.some((x) => (x.kind === 'step' && (x.status === 'running' || x.status === 'waiting')) || (x.kind === 'delegate' && x.status === 'running'));
  return (
    <div>
      <div className="mb-3 flex h-7 items-center gap-2.5">
        <BotFace look={role?.look ?? OPENBOT_LOOK} size={28} className="shrink-0" />
        <span className="text-[14px] font-semibold">{role?.name ?? t.agent ?? 'openbot'}</span>
        {t.model && <span className="truncate font-mono text-[11.5px] text-faint">{modelLabel(t.model, models)}</span>}
      </div>

      {t.notes.map((n, i) => (
        <p key={i} className="mb-3 flex items-start gap-2 text-[13.5px] text-muted">
          <Glyph name="info" size={15} className="mt-0.5 shrink-0" />
          {n}
        </p>
      ))}
      {t.memories.length > 0 && (
        <details className="mb-3 text-[13.5px] text-muted">
          <summary className="cursor-pointer select-none hover:text-ink">Remembered {count(t.memories.length, 'thing')}</summary>
          <ul className="mt-2 space-y-1 border-l border-line pl-3.5">
            {t.memories.map((m) => (
              <li key={m.id}>
                {m.text} <span className="font-mono text-[11px] text-faint">{m.scope === 'shared' ? 'shared' : m.scope}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <Work t={t} />

      {t.approvals.map((a) => (
        <div key={a.id} className="mb-5">
          <ApprovalCard a={a} />
        </div>
      ))}

      {t.sources.length > 0 && <Sources sources={t.sources} />}

      {t.answer ? <Markdown text={t.answer} sources={t.sources} streaming={t.streaming} className="text-[16px] leading-[1.65]" /> : waitingForWords && <span className="caret text-muted" aria-label="Writing" />}

      {t.stopped && <p className="label mt-3">Stopped</p>}
      {t.error && (
        <div role="alert" className="mt-4 flex flex-wrap items-center gap-3 rounded-[14px] bg-surface px-4 py-3 text-[13.5px] shadow-[inset_0_0_0_1px_var(--line)]">
          <Glyph name="warning" size={16} className="shrink-0 text-deny" />
          <span className="min-w-0 flex-1 leading-relaxed">{t.error}</span>
          {onRetry && last && !t.running && (
            <Button size="sm" icon="retry" onClick={onRetry}>
              Retry
            </Button>
          )}
        </div>
      )}

      {!t.running && (t.answer || t.stopped) && (
        <div className="-ml-1.5 mt-3 flex items-center gap-0.5">
          {t.answer && <IconButton icon={copied ? 'check' : 'copy'} label="Copy the answer" size={30} glyph={14} onClick={() => copy(t.answer)} />}
          {last && onRetry && <IconButton icon="retry" label="Answer again" size={30} glyph={14} onClick={onRetry} />}
          <span className="ml-2 truncate font-mono text-[11px] text-faint">{[t.usage ? `${(t.usage.input + t.usage.output).toLocaleString()} tokens` : null, t.ms ? seconds(t.ms) : null].filter(Boolean).join(' · ')}</span>
        </div>
      )}
    </div>
  );
}

export const Turn = memo(function Turn({ t, last, onRetry, onEdit }: { t: TurnView; last: boolean; onRetry?: () => void; onEdit?: (m: Message) => void }) {
  const answered = t.agent || t.running || t.answer || t.error || t.items.length;
  return (
    <div className="space-y-6">
      {t.user && <UserMessage m={t.user} onEdit={onEdit ? () => onEdit(t.user!) : undefined} />}
      {answered ? <Answer t={t} last={last} onRetry={onRetry} /> : null}
    </div>
  );
});
