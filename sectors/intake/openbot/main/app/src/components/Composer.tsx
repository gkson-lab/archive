// The composer, the chat screen's focal point. Everything the next answer depends on sits under the text: attach,
// the agent, the personality, Think, DeepSearch and the model. Enter sends, Shift+Enter starts a new line, @ picks
// an agent to hand the message to, and Esc stops an answer.
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { bytes, cx, modelLabel } from '../lib/format.ts';
import { fail, pullModel, saveSetting, setState, toast, useApp } from '../lib/store.ts';
import { openUrl } from '../lib/tauri.ts';
import type { ModelInfo, Persona, Think } from '../lib/types.ts';
import { BotFace } from './BotFace.tsx';
import { Glyph } from './icons.tsx';
import { Chip, IconButton, Menu, MenuItem, MenuLabel, MenuSep, Spinner } from './ui.tsx';

export interface ComposerHandle {
  addFiles(files: File[]): void;
  restore(text: string, files: File[]): void;
  setText(text: string): void;
  focus(): void;
}

interface Props {
  centered: boolean;
  running: boolean;
  roleId: string;
  personaId: string;
  model: string | null;
  onSend(text: string, files: File[]): void;
  onStop(): void;
  onChange(patch: { roleId?: string; personaId?: string; model?: string }): void;
}

const MAX_FILES = 10;
const MAX_BYTES = 20 * 1024 * 1024;
const TEXT_EXT =
  /\.(txt|md|markdown|csv|tsv|json|jsonl|ya?ml|toml|xml|html?|css|scss|js|mjs|cjs|jsx|ts|tsx|py|rb|go|rs|java|kt|c|h|cc|cpp|hpp|cs|php|sh|bash|zsh|ps1|bat|sql|ini|cfg|conf|log|tex|rst|swift|scala|lua|r|vue|svelte|dart|ex|exs|erl|hs|ml|clj|gradle|properties|env)$/i;

export function fileKind(f: File): 'image' | 'pdf' | 'text' | null {
  if (/^image\/(png|jpe?g|webp|gif)$/.test(f.type) || /\.(png|jpe?g|webp|gif)$/i.test(f.name)) return 'image';
  if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) return 'pdf';
  if (
    f.type.startsWith('text/') ||
    /json|xml|yaml|javascript|typescript|x-sh|sql|toml/.test(f.type) ||
    TEXT_EXT.test(f.name) ||
    /^(dockerfile|makefile|readme|license)$/i.test(f.name)
  )
    return 'text';
  return null;
}

function FitTag({ m }: { m: ModelInfo }) {
  if (!m.fit) return null;
  const v = m.fit.verdict;
  return (
    <span className={cx('font-mono text-[11px]', v === 'fits' ? 'text-allow' : v === 'slow' ? 'text-ask' : 'text-deny')}>
      {v === 'fits' ? `fits${m.fit.tokensPerSec ? ` · ~${Math.round(m.fit.tokensPerSec)} tok/s` : ''}` : v === 'slow' ? 'slow here' : "won't fit"}
    </span>
  );
}

function ModelRow({ m, active, onPick }: { m: ModelInfo; active: boolean; onPick: () => void }) {
  const pull = useApp((s) => s.pulls[m.id]);
  const pulling = pull && !pull.done;
  const pct = pull && pull.total ? Math.round((pull.completed / pull.total) * 100) : 0;
  return (
    <div
      className={cx('flex items-center gap-3 rounded-ctl px-2.5 py-2', m.ready && 'cursor-pointer hover:bg-surface-2')}
      onClick={m.ready ? onPick : undefined}
      role={m.ready ? 'menuitem' : undefined}
    >
      <div className="min-w-0 flex-1">
        <div className={cx('truncate text-[13.5px]', active && 'font-semibold', !m.ready && 'text-muted')}>{m.label}</div>
        <div className="mt-0.5 flex items-center gap-2 truncate font-mono text-[11px] text-faint">
          <span className="truncate">
            {[m.local ? m.id : m.provider, m.vision ? 'sees' : null, m.thinks !== 'no' ? 'thinks' : null].filter(Boolean).join(' · ')}
          </span>
          <FitTag m={m} />
        </div>
        {pulling && (
          <div className="mt-1 h-1 overflow-hidden rounded-full bg-line">
            <div className="h-full bg-ink transition-[width]" style={{ width: `${pct}%` }} />
          </div>
        )}
      </div>
      {active && <Glyph name="check" size={14} strokeWidth={2} className="text-accent-text" />}
      {!m.ready &&
        (pulling ? (
          <span className="font-mono text-[11px] text-muted">{pct}%</span>
        ) : (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              pullModel(m.ref).catch(fail);
            }}
            className="flex h-7 items-center gap-1 rounded-full px-2.5 font-mono text-[11px] text-muted shadow-[inset_0_0_0_1px_var(--line-2)] hover:text-ink"
            title={`Download ${m.label}`}
          >
            <Glyph name="download" size={12} />
            {m.sizeGb ? `${m.sizeGb} GB` : 'Get'}
          </button>
        ))}
    </div>
  );
}

function ModelPicker({ value, onPick, up }: { value: string | null; onPick: (ref: string) => void; up: boolean }) {
  const models = useApp((s) => s.models);
  const current = models?.models.find((m) => m.ref === value);
  const local = models?.models.filter((m) => m.local) ?? [];
  const cloud = models?.models.filter((m) => !m.local) ?? [];
  return (
    <Menu
      placement={up ? 'top-end' : 'bottom-end'}
      className="max-h-[min(70vh,560px)] w-[360px] overflow-y-auto"
      trigger={({ ref, toggle, open }) => (
        <button
          ref={ref}
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-label={`Model: ${modelLabel(value, models)}`}
          className="inline-flex h-8 max-w-[220px] items-center gap-1.5 rounded-full px-3 text-muted transition-colors hover:bg-surface-2 hover:text-ink"
          title="Model"
        >
          <span className="truncate font-mono text-[12.5px]">{modelLabel(value, models)}</span>
          {current && !current.ready && <span className="font-mono text-[11px] text-ask">not downloaded</span>}
          <Glyph name="chevronDown" size={14} />
        </button>
      )}
    >
      {(close) => (
        <>
          <MenuLabel>On this PC</MenuLabel>
          {!models && (
            <div className="flex items-center gap-2 px-2.5 py-2 text-[13px] text-muted">
              <Spinner /> Looking for models…
            </div>
          )}
          {models && !models.ollama && (
            <div className="px-2.5 pb-2 text-[13px] leading-relaxed text-muted">
              Ollama isn't running, so local models can't answer. Start it, or get it from ollama.com.
            </div>
          )}
          {local.map((m) => (
            <ModelRow
              key={m.ref}
              m={m}
              active={m.ref === value}
              onPick={() => {
                onPick(m.ref);
                close();
              }}
            />
          ))}
          <MenuSep />
          <MenuLabel>Cloud</MenuLabel>
          {cloud.map((m) => (
            <ModelRow
              key={m.ref}
              m={m}
              active={m.ref === value}
              onPick={() => {
                onPick(m.ref);
                close();
              }}
            />
          ))}
          {!cloud.length && (
            <MenuItem
              icon={<Glyph name="key" size={16} />}
              sub="GPT, Claude and OpenRouter appear once their key is added"
              onClick={() => {
                close();
                setState({ view: 'connectors' });
              }}
            >
              Add a model key
            </MenuItem>
          )}
          <MenuSep />
          <MenuItem
            icon={<Glyph name="models" size={16} />}
            onClick={() => {
              close();
              setState({ view: 'models' });
            }}
          >
            Manage models
          </MenuItem>
        </>
      )}
    </Menu>
  );
}

function ThinkChip({ thinks }: { thinks: ModelInfo['thinks'] | undefined }) {
  const think = useApp((s) => s.draft.think);
  const last = useRef<Think>(think === 'off' ? 'medium' : think);
  const set = (t: Think) => {
    if (t !== 'off') last.current = t;
    setState((s) => ({ draft: { ...s.draft, think: t } }));
    void saveSetting('think', t).catch(() => {});
  };
  const off = thinks === 'no';
  const on = think !== 'off' && !off;
  const short = { low: 'low', medium: 'med', high: 'high', off: '' }[think];
  return (
    <div className={cx('inline-flex shrink-0 items-stretch rounded-full transition-colors duration-300', on ? 'bg-ink text-bg' : '')}>
      <Chip
        pressed={on}
        disabled={off}
        onClick={() => set(on ? 'off' : last.current)}
        title={
          off
            ? 'This model answers without thinking'
            : on
              ? 'Think is on: the model reasons before it answers'
              : 'Think: let the model reason before it answers'
        }
        className={on ? 'rounded-r-none pr-2' : ''}
      >
        Think
      </Chip>
      {on && (
        <Menu
          placement="top-start"
          trigger={({ ref, toggle, open }) => (
            <button
              ref={ref}
              type="button"
              onClick={toggle}
              aria-expanded={open}
              aria-label={`How hard to think: ${think}`}
              className="inline-flex h-8 items-center gap-1 rounded-r-full border-l border-bg/20 pl-2 pr-3 font-mono text-[11.5px]"
            >
              {short}
              <Glyph name="chevronDown" size={12} />
            </button>
          )}
        >
          {(close) => (
            <>
              <MenuLabel>How hard to think</MenuLabel>
              {(['low', 'medium', 'high'] as Think[]).map((t) => (
                <MenuItem
                  key={t}
                  active={think === t}
                  sub={t === 'low' ? 'Quick, for easy questions' : t === 'medium' ? 'The usual' : 'Slow and thorough, for hard problems'}
                  onClick={() => {
                    set(t);
                    close();
                  }}
                >
                  {t[0]!.toUpperCase() + t.slice(1)}
                </MenuItem>
              ))}
            </>
          )}
        </Menu>
      )}
    </div>
  );
}

export const Composer = forwardRef<ComposerHandle, Props>(function Composer({ centered, running, roleId, personaId, model, onSend, onStop, onChange }, ref) {
  const roles = useApp((s) => s.roles);
  const personas = useApp((s) => s.personas);
  const models = useApp((s) => s.models);
  const deepSearch = useApp((s) => s.draft.deepSearch);
  const pull = useApp((s) => (model ? s.pulls[model.replace(/^ollama\//, '')] : undefined));
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [caret, setCaret] = useState(0);
  const [pick, setPick] = useState(0);
  const [noMention, setNoMention] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const role = roles.find((r) => r.id === roleId);
  const persona = personas.find((p) => p.id === personaId);
  const info = models?.models.find((m) => m.ref === model);

  const previews = useMemo(() => files.map((f) => (fileKind(f) === 'image' ? URL.createObjectURL(f) : null)), [files]);
  useEffect(() => () => previews.forEach((u) => u && URL.revokeObjectURL(u)), [previews]);

  const add = (list: File[]) => {
    const ok: File[] = [];
    for (const f of list) {
      if (!fileKind(f)) toast(`openbot can't read ${f.name}. It reads images (PNG, JPEG, WebP, GIF), PDFs and text files.`, 'error');
      else if (f.size > MAX_BYTES) toast(`${f.name} is larger than 20 MB.`, 'error');
      else ok.push(f);
    }
    setFiles((cur) => {
      const next = [...cur, ...ok];
      if (next.length > MAX_FILES) toast(`Up to ${MAX_FILES} files go with one message.`, 'error');
      return next.slice(0, MAX_FILES);
    });
    area.current?.focus();
  };

  useImperativeHandle(ref, () => ({
    addFiles: add,
    restore: (t, f) => {
      setText(t);
      setFiles(f);
      requestAnimationFrame(() => area.current?.focus());
    },
    setText: (t) => {
      setText(t);
      requestAnimationFrame(() => {
        const el = area.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(t.length, t.length);
      });
    },
    focus: () => area.current?.focus(),
  }));

  // The field grows with its text, up to 40% of the window.
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${Math.min(el.scrollHeight, Math.round(innerHeight * 0.4))}px`;
  }, [text, centered]);

  // "@co" before the caret offers agents to hand the message to.
  const mention = useMemo(() => {
    if (noMention) return null;
    const m = /(?:^|\s)@([a-z0-9-]*)$/i.exec(text.slice(0, caret));
    if (!m) return null;
    const q = m[1]!.toLowerCase();
    const list = roles.filter((r) => r.id.startsWith(q) || r.name.toLowerCase().startsWith(q)).slice(0, 6);
    return list.length ? { q, list, at: caret - q.length - 1 } : null;
  }, [text, caret, roles, noMention]);
  useEffect(() => setPick(0), [mention?.q]);

  const insertMention = (id: string) => {
    if (!mention) return;
    const next = `${text.slice(0, mention.at)}@${id} ${text.slice(caret)}`;
    setText(next);
    const at = mention.at + id.length + 2;
    requestAnimationFrame(() => {
      area.current?.setSelectionRange(at, at);
      setCaret(at);
    });
  };

  const canSend = !running && (text.trim().length > 0 || files.length > 0);
  const send = () => {
    if (!canSend) return;
    onSend(text.trim(), files);
    setText('');
    setFiles([]);
  };

  const notice = (() => {
    if (!models || !info?.local) return null;
    if (!models.ollama)
      return (
        <>
          <span className="flex-1">Ollama isn't running on this PC, so local models can't answer. Start Ollama, or install it.</span>
          <button type="button" onClick={() => void openUrl('https://ollama.com/download')} className="font-medium text-accent-text hover:underline">
            Get Ollama
          </button>
        </>
      );
    if (!info.ready)
      return pull && !pull.done ? (
        <>
          <span className="flex-1">
            Downloading {info.label}… {pull.total ? `${Math.round((pull.completed / pull.total) * 100)}%` : pull.status}
          </span>
          <Spinner />
        </>
      ) : (
        <>
          <span className="flex-1">
            {info.label} isn't downloaded yet
            {info.sizeGb ? ` (${info.sizeGb} GB)` : ''}. Until it is, another downloaded model answers.
          </span>
          <button type="button" onClick={() => pullModel(info.ref).catch(fail)} className="font-medium text-accent-text hover:underline">
            Download
          </button>
        </>
      );
    return null;
  })();

  return (
    <div className="relative">
      {mention && (
        <div
          className="rise absolute bottom-full left-3 z-20 mb-2 w-72 rounded-card bg-raised p-1.5 shadow-float"
          role="listbox"
          aria-label="Hand the message to"
        >
          <div className="label px-2.5 pb-1.5 pt-1.5">Hand this message to</div>
          {mention.list.map((r, i) => (
            <button
              key={r.id}
              type="button"
              role="option"
              aria-selected={i === pick}
              onMouseDown={(e) => {
                e.preventDefault();
                insertMention(r.id);
              }}
              className={cx('flex w-full items-center gap-3 rounded-ctl px-2.5 py-2 text-left', i === pick ? 'bg-surface-2' : 'hover:bg-surface-2')}
            >
              <BotFace look={r.look} size={22} />
              <span className="min-w-0 flex-1">
                <span className="block text-[13.5px]">{r.name}</span>
                <span className="block truncate text-xs text-muted">{r.job}</span>
              </span>
              <span className="font-mono text-[11px] text-faint">@{r.id}</span>
            </button>
          ))}
        </div>
      )}

      <div className="rounded-composer bg-surface shadow-[inset_0_0_0_1px_var(--line)] transition-shadow duration-300 focus-within:shadow-[inset_0_0_0_1px_var(--line-2)]">
        {notice && <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3 text-[13px] text-muted">{notice}</div>}

        {files.length > 0 && (
          <div className="flex flex-wrap gap-2 px-4 pt-4">
            {files.map((f, i) => (
              <div key={`${f.name}-${i}`} className="group relative flex h-14 items-center gap-2.5 rounded-[12px] bg-surface-2 pr-3.5" title={f.name}>
                {previews[i] ? (
                  <img src={previews[i]!} alt="" width={56} height={56} className="h-full w-14 rounded-l-[12px] object-cover" />
                ) : (
                  <span className="flex h-full w-11 items-center justify-center text-muted">
                    <Glyph name="file" size={20} />
                  </span>
                )}
                <span className="max-w-[150px]">
                  <span className="block truncate text-[13px]">{f.name}</span>
                  <span className="block font-mono text-[11px] text-faint">{bytes(f.size)}</span>
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${f.name}`}
                  onClick={() => setFiles((cur) => cur.filter((_, j) => j !== i))}
                  className="absolute -right-1.5 -top-1.5 flex size-5 items-center justify-center rounded-full bg-ink text-bg opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                >
                  <Glyph name="close" size={11} />
                </button>
              </div>
            ))}
          </div>
        )}

        <textarea
          ref={area}
          value={text}
          rows={1}
          aria-label="Message"
          placeholder={role ? (role.id === 'openbot' ? 'Ask anything. @ hands it to an agent' : `Ask ${role.name} anything`) : 'Ask anything'}
          onChange={(e) => {
            setText(e.target.value);
            setCaret(e.target.selectionStart);
            setNoMention(false);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onPaste={(e) => {
            const pasted = [...e.clipboardData.files];
            if (pasted.length) {
              e.preventDefault();
              add(pasted);
            }
          }}
          onKeyDown={(e) => {
            if (mention) {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                setPick((p) => (p + (e.key === 'ArrowDown' ? 1 : -1) + mention.list.length) % mention.list.length);
                return;
              }
              if (e.key === 'Enter' || e.key === 'Tab') {
                e.preventDefault();
                insertMention(mention.list[pick]!.id);
                return;
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                setNoMention(true);
                return;
              }
            }
            if (e.key === 'Escape' && running) {
              e.preventDefault();
              onStop();
              return;
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
          className={cx(
            'block w-full resize-none bg-transparent px-5 text-[16px] leading-relaxed text-ink placeholder:text-faint focus:outline-none',
            centered ? 'min-h-[84px] pt-5' : 'min-h-[56px] pt-4',
          )}
        />

        {/* The chips scroll sideways on a narrow screen; Send stays put. */}
        <div className="flex items-center gap-1.5 px-3 pb-3 pt-1">
          <div className="-my-1 flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-1 [scrollbar-width:none] max-sm:[mask-image:linear-gradient(to_right,black_calc(100%-32px),transparent)] [&>*]:shrink-0">
            <input
              ref={fileInput}
              type="file"
              multiple
              hidden
              accept="image/png,image/jpeg,image/webp,image/gif,application/pdf,text/*,.md,.json,.yaml,.yml,.toml,.csv,.ts,.tsx,.js,.py,.rs,.go"
              onChange={(e) => {
                add([...(e.target.files ?? [])]);
                e.target.value = '';
              }}
            />
            <IconButton icon="attach" label="Attach images, PDFs or text files" glyph={17} onClick={() => fileInput.current?.click()} />

            <Menu
              placement={centered ? 'bottom-start' : 'top-start'}
              className="w-80"
              trigger={({ ref: r, toggle }) => (
                <Chip ref={r} onClick={toggle} title="Agent for this chat" className="pl-2">
                  {role && <BotFace look={role.look} size={20} />}
                  <span className="max-w-[110px] truncate text-ink">{role?.name ?? roleId}</span>
                  <Glyph name="chevronDown" size={13} />
                </Chip>
              )}
            >
              {(close) => (
                <>
                  <MenuLabel>Agent for this chat</MenuLabel>
                  {roles.map((r) => (
                    <MenuItem
                      key={r.id}
                      icon={<BotFace look={r.look} size={20} />}
                      active={r.id === roleId}
                      sub={r.job}
                      onClick={() => {
                        onChange({ roleId: r.id });
                        close();
                      }}
                    >
                      {r.name}
                    </MenuItem>
                  ))}
                  <MenuSep />
                  <MenuItem
                    icon={<Glyph name="edit" size={15} />}
                    onClick={() => {
                      close();
                      setState({ view: 'agents' });
                    }}
                  >
                    Make or change agents
                  </MenuItem>
                </>
              )}
            </Menu>

            <Menu
              placement={centered ? 'bottom-start' : 'top-start'}
              className="w-72"
              trigger={({ ref: r, toggle }) => (
                <Chip ref={r} onClick={toggle} title="Personality" className="max-sm:hidden">
                  <span className="max-w-[90px] truncate">{persona?.name ?? personaId}</span>
                  <Glyph name="chevronDown" size={13} />
                </Chip>
              )}
            >
              {(close) => (
                <>
                  <MenuLabel>Personality</MenuLabel>
                  {personas.map((p: Persona) => (
                    <MenuItem
                      key={p.id}
                      active={p.id === personaId}
                      sub={p.about}
                      onClick={() => {
                        onChange({ personaId: p.id });
                        close();
                      }}
                    >
                      {p.name}
                    </MenuItem>
                  ))}
                </>
              )}
            </Menu>

            <ThinkChip thinks={info?.thinks} />

            <Chip
              pressed={deepSearch}
              onClick={() =>
                setState((s) => ({
                  draft: { ...s.draft, deepSearch: !s.draft.deepSearch },
                }))
              }
              title={
                deepSearch
                  ? 'DeepSearch is on: openbot searches the web, reads the pages and answers with sources'
                  : 'DeepSearch: search the web and answer with sources'
              }
            >
              DeepSearch
            </Chip>

            <div className="flex-1" />

            <ModelPicker value={model} onPick={(m) => onChange({ model: m })} up={!centered} />
          </div>

          {running ? (
            <button
              type="button"
              onClick={onStop}
              aria-label="Stop the answer"
              title="Stop (Esc)"
              className="flex size-9 shrink-0 items-center justify-center rounded-full bg-ink text-bg transition-transform active:scale-95"
            >
              <Glyph name="stop" size={14} strokeWidth={0} fill="currentColor" />
            </button>
          ) : (
            <button
              type="button"
              onClick={send}
              disabled={!canSend}
              aria-label="Send"
              title="Send (Enter)"
              className="flex size-9 shrink-0 items-center justify-center rounded-full transition-[transform,background-color,color] duration-300 enabled:bg-accent enabled:text-accent-ink enabled:hover:bg-ink enabled:hover:text-bg enabled:active:scale-95 disabled:bg-surface-2 disabled:text-faint"
            >
              <Glyph name="send" size={18} strokeWidth={2} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
});
