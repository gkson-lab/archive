// Agents: each has a job, a model, a personality, its own permissions and a private memory, and all of them read
// the one shared memory. Make your own, change the built-in ones, or import a role file from the website's builder.
import { useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.ts';
import { cx, modelLabel, resolveRef, slug } from '../lib/format.ts';
import { ask, fail, openChat, refreshRoles, setState, toast, useApp } from '../lib/store.ts';
import { pickFolder, saveText } from '../lib/tauri.ts';
import type { Look, Perm, Role } from '../lib/types.ts';
import { BotFace, PROTOTYPE } from '../components/BotFace.tsx';
import { Glyph } from '../components/icons.tsx';
import { Button, Chip, Field, IconButton, inputCls, permTone, PermSwitch, rowsCls, Screen, Section, selectCls, textareaCls } from '../components/ui.tsx';

const CAPS: { key: string; label: string; about: string }[] = [
  { key: 'web', label: 'Web', about: 'Search the web and read pages' },
  { key: 'files', label: 'Files', about: 'Read and change files, only inside the folders below' },
  { key: 'shell', label: 'Commands', about: 'Run commands, only inside those folders' },
  { key: 'connectors', label: 'Connectors', about: 'Use connected services; set each one on its own below' },
  { key: 'memory', label: 'Save memories', about: 'Reading its own memory and the shared one is always allowed' },
];

const FINISHES = ['gloss', 'porcelain', 'chrome', 'matte', 'satin', 'glitter', 'disco', 'gold'];
const GEARS = ['antenna', 'headset', 'hardhat', 'monocle', 'beret', 'partyhat', 'gradcap', 'crown'];
const GEAR_NAMES: Record<string, string> = { antenna: 'Antenna', headset: 'Headset', hardhat: 'Hard hat', monocle: 'Monocle', beret: 'Beret', partyhat: 'Party hat', gradcap: 'Grad cap', crown: 'Crown', prototype: 'Prototype' };

const PRESETS: Look[] = [
  { body: '#1b1e22', eyes: '#47c7fc', accent: '#ff8000', finish: 'gloss', gear: 'antenna' },
  { body: '#141b33', eyes: '#ffb547', accent: '#ffb547', finish: 'glitter', gear: 'headset' },
  { body: '#eef0ea', eyes: '#2c5cff', accent: '#ff6a2c', finish: 'porcelain', gear: 'hardhat' },
  { body: '#c9ccd2', eyes: '#3fd7ff', accent: '#e8c46a', finish: 'chrome', gear: 'monocle' },
  { body: '#262322', eyes: '#ff8a7a', accent: '#ff5a5f', finish: 'matte', gear: 'beret' },
  { body: '#2a1640', eyes: '#ff5fae', accent: '#ff5fae', finish: 'disco', gear: 'partyhat' },
  { body: '#1d2a5c', eyes: '#ffcf4a', accent: '#6b7cff', finish: 'satin', gear: 'gradcap' },
  { body: '#2b2410', eyes: '#fff3c4', accent: '#e8c46a', finish: 'gold', gear: 'crown' },
];

type Form = { id: string; name: string; job: string; prompt: string; model: string; persona: string; look: Look; permissions: Record<string, Perm>; folders: string[]; max_steps: number };

function blankForm(n: number): Form {
  return {
    id: '',
    name: '',
    job: '',
    prompt: '',
    model: '',
    persona: 'default',
    look: PRESETS[(n % (PRESETS.length - 1)) + 1]!,
    permissions: { web: 'ask', files: 'ask', shell: 'deny', connectors: 'ask', memory: 'allow' },
    folders: [],
    max_steps: 12,
  };
}

/** What an agent may do, in words: "allowed web · asks files, connectors · never commands". */
function PermLine({ r }: { r: Role }) {
  const groups: [Perm, string][] = [
    ['allow', 'allowed'],
    ['ask', 'asks first'],
    ['deny', 'never'],
  ];
  const parts = groups
    .map(([p, word]) => [word, CAPS.filter((c) => (r.permissions[c.key] ?? 'ask') === p).map((c) => c.label.toLowerCase())] as const)
    .filter(([, list]) => list.length);
  return (
    <p className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11.5px] text-faint">
      {parts.map(([word, list]) => (
        <span key={word}>
          <span className="text-muted">{word}</span> {list.join(', ')}
        </span>
      ))}
    </p>
  );
}

function AgentRow({ r, onOpen }: { r: Role; onOpen: () => void }) {
  const models = useApp((s) => s.models);
  return (
    <li className="grid grid-cols-[52px_minmax(0,1fr)] items-center gap-x-5 gap-y-3 py-6 sm:grid-cols-[68px_minmax(0,1fr)_auto]">
      <BotFace look={r.look} size={64} className="max-sm:w-[52px]" />
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
          <h2 className="title text-[26px]">{r.name}</h2>
          <span className="font-mono text-[12px] text-faint">@{r.id}</span>
          <span className="font-mono text-[12px] text-faint">{r.model ? modelLabel(resolveRef(r.model, models), models) : 'default model'}</span>
          {r.changed && <span className="font-mono text-[12px] text-faint">· changed</span>}
        </div>
        <p className="mt-1 max-w-[560px] text-[14px] leading-snug text-muted">{r.job}</p>
        <PermLine r={r} />
      </div>
      <div className="col-span-2 flex gap-2 sm:col-span-1">
        <Button
          size="sm"
          kind="ghost"
          onClick={() => {
            setState((s) => ({ draft: { ...s.draft, roleId: r.id, personaId: null, model: null } }));
            openChat(null);
          }}
        >
          Chat
        </Button>
        <Button size="sm" onClick={onOpen}>
          Edit
        </Button>
      </div>
    </li>
  );
}

function LookEditor({ look, onChange }: { look: Look; onChange: (l: Look) => void }) {
  const unlocked = useApp((s) => !!s.settings['secret.unlocked']);
  const presets = unlocked ? [...PRESETS, PROTOTYPE] : PRESETS;
  const gears = unlocked ? [...GEARS, 'prototype'] : GEARS;
  return (
    <div className="flex flex-wrap gap-10">
      <div className="grid w-[200px] place-items-center rounded-card bg-surface py-8 shadow-[inset_0_0_0_1px_var(--line)]">
        <BotFace look={look} size={128} tilt />
      </div>
      <div className="min-w-[280px] flex-1 space-y-6">
        <div>
          <div className="label mb-2">Start from</div>
          <div className="flex flex-wrap gap-1.5">
            {presets.map((p, i) => (
              <button key={i} type="button" onClick={() => onChange(p)} className="grid size-11 place-items-center rounded-full transition-shadow hover:shadow-[inset_0_0_0_1px_var(--line-2)]" title={`${p.finish}, ${GEAR_NAMES[p.gear] ?? p.gear}`} aria-label={`Start from ${p.finish}, ${GEAR_NAMES[p.gear] ?? p.gear}`}>
                <BotFace look={p} size={32} />
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-6">
          {(['body', 'eyes', 'accent'] as const).map((k) => (
            <label key={k} className="flex items-center gap-2.5 text-[13.5px]">
              <input type="color" value={look[k]} onChange={(e) => onChange({ ...look, [k]: e.target.value })} className="size-8 cursor-pointer rounded-full bg-transparent p-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-full [&::-webkit-color-swatch]:border-0 [&::-moz-color-swatch]:rounded-full [&::-moz-color-swatch]:border-0" />
              {k === 'body' ? 'Body' : k === 'eyes' ? 'Eyes' : 'Accent'}
            </label>
          ))}
        </div>
        <div>
          <div className="label mb-2">Finish</div>
          <div className="flex flex-wrap gap-1.5">
            {FINISHES.map((f) => (
              <Chip key={f} pressed={look.finish === f} onClick={() => onChange({ ...look, finish: f })} className="capitalize">
                {f}
              </Chip>
            ))}
          </div>
        </div>
        <div>
          <div className="label mb-2">Gear</div>
          <div className="flex flex-wrap gap-1.5">
            {gears.map((g) => (
              <Chip key={g} pressed={look.gear === g} onClick={() => onChange({ ...look, gear: g })}>
                {GEAR_NAMES[g] ?? g}
              </Chip>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function AgentEditor({ initial, onClose }: { initial: Role | null; onClose: () => void }) {
  const roles = useApp((s) => s.roles);
  const models = useApp((s) => s.models);
  const personas = useApp((s) => s.personas);
  const connectors = useApp((s) => s.connectors);
  const isNew = !initial;
  const [f, setF] = useState<Form>(() =>
    initial
      ? { id: initial.id, name: initial.name, job: initial.job, prompt: initial.prompt, model: initial.model ?? '', persona: initial.persona, look: initial.look, permissions: { ...initial.permissions }, folders: [...initial.folders], max_steps: initial.max_steps }
      : blankForm(roles.length),
  );
  const [idEdited, setIdEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<Form>) => setF((cur) => ({ ...cur, ...patch }));
  const setPerm = (key: string, p: Perm | null) =>
    setF((cur) => {
      const permissions = { ...cur.permissions };
      if (p) permissions[key] = p;
      else delete permissions[key];
      return { ...cur, permissions };
    });

  const modelOptions = useMemo(() => {
    const list = (models?.models ?? []).map((m) => ({ value: m.ref, label: `${m.label}${m.local ? '' : ` (${m.provider})`}${m.local && !m.ready ? ' · not downloaded' : ''}` }));
    if (f.model && !list.some((o) => o.value === f.model || o.value === resolveRef(f.model, models))) list.unshift({ value: f.model, label: f.model });
    return list;
  }, [models, f.model]);

  const save = async () => {
    const id = isNew ? f.id || slug(f.name) : f.id;
    if (!f.name.trim()) return toast('Give the agent a name.', 'error');
    if (isNew && roles.some((r) => r.id === id)) return toast(`There is already an agent called @${id}. Pick another id.`, 'error');
    setBusy(true);
    const body = { ...f, id, name: f.name.trim(), job: f.job.trim(), prompt: f.prompt.trim() || `You are ${f.name.trim()}. ${f.job.trim()}`, model: f.model || undefined };
    try {
      await api(isNew ? '/roles' : `/roles/${id}`, { method: isNew ? 'POST' : 'PUT', json: body });
      await refreshRoles();
      toast(isNew ? `${body.name} is ready. Mention @${id} in any chat.` : `${body.name} is saved.`);
      onClose();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!initial) return;
    const builtin = initial.builtin;
    const ok = await ask({
      title: builtin ? `Reset ${initial.name}?` : `Delete ${initial.name}?`,
      text: builtin ? `${initial.name} goes back to how openbot ships it. Its memories stay.` : `${initial.name} is deleted. Chats it answered stay; its private memories stay in Memory, where you can delete them or share them.`,
      ok: builtin ? 'Reset' : 'Delete',
      danger: !builtin,
    });
    if (!ok) return;
    try {
      await api(`/roles/${initial.id}`, { method: 'DELETE' });
      await refreshRoles();
      onClose();
    } catch (e) {
      fail(e);
    }
  };

  const exportRole = async () => {
    if (!initial) return;
    try {
      const text = await api<string>(`/roles/${initial.id}/export`);
      if (await saveText(`${initial.id}.role.yaml`, text)) toast(`Saved ${initial.id}.role.yaml.`);
    } catch (e) {
      fail(e);
    }
  };

  const connectorPerms = connectors.filter((c) => c.enabled || f.permissions[`connector:${c.id}`]);
  const allConnectors = f.permissions.connectors ?? 'ask';

  return (
    <Screen
      title={isNew ? 'New agent' : f.name || initial!.name}
      meta={isNew ? 'Agents · new' : `Agents · @${f.id}`}
      sub={isNew ? 'Give it a job and decide what it may do on its own.' : initial!.job}
      actions={
        <>
          <Button kind="ghost" icon="chevronRight" onClick={onClose} className="[&>svg]:rotate-180">
            All agents
          </Button>
          {!isNew && (
            <Button icon="download" onClick={() => void exportRole()}>
              Export
            </Button>
          )}
        </>
      }
    >
      <Section title="Look" sub="How it shows up next to its answers and in approval cards.">
        <LookEditor look={f.look} onChange={(look) => set({ look })} />
      </Section>

      <Section title="Job">
        <div className="grid gap-x-8 gap-y-6 sm:grid-cols-2">
          <Field label="Name">
            <input className={inputCls} value={f.name} onChange={(e) => set({ name: e.target.value, ...(isNew && !idEdited ? { id: slug(e.target.value) } : {}) })} placeholder="Tutor, Chef, Analyst…" maxLength={40} />
          </Field>
          <Field label="Mention as" hint={isNew ? 'Type @ and this in a chat to hand a message to it.' : "The id can't change."}>
            <div className="flex items-center border-b border-line-2 transition-colors focus-within:border-ink">
              <span className="font-mono text-[15px] text-faint">@</span>
              <input
                className="h-10 min-w-0 flex-1 bg-transparent px-1 font-mono text-[15px] focus:outline-none disabled:text-muted"
                value={f.id}
                disabled={!isNew}
                onChange={(e) => {
                  setIdEdited(true);
                  set({ id: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 32) });
                }}
              />
            </div>
          </Field>
          <Field label="What it does" className="sm:col-span-2" hint="One line. Other agents read it to decide what to hand over.">
            <input className={inputCls} value={f.job} onChange={(e) => set({ job: e.target.value })} placeholder="Explains anything step by step and checks you understood." maxLength={200} />
          </Field>
          <Field label="Instructions" className="sm:col-span-2" hint="Its standing orders: how to work, what to check, what to avoid.">
            <textarea className={cx(textareaCls, 'min-h-[140px] font-mono text-[13px]')} value={f.prompt} onChange={(e) => set({ prompt: e.target.value })} placeholder="You are Tutor. Explain one idea at a time, ask a short question to check, and…" />
          </Field>
          <Field label="Model" hint="A model that isn't downloaded falls back to the default.">
            <select className={selectCls} value={f.model} onChange={(e) => set({ model: e.target.value })}>
              <option value="">The default model</option>
              {modelOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Personality">
            <select className={selectCls} value={f.persona} onChange={(e) => set({ persona: e.target.value })}>
              {personas.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Steps per answer" hint="How many tool calls it may make before it must answer.">
            <input className={inputCls} type="number" min={1} max={40} value={f.max_steps} onChange={(e) => set({ max_steps: Math.max(1, Math.min(40, Number(e.target.value) || 1)) })} />
          </Field>
        </div>
      </Section>

      <Section title="Permissions" sub="Allow: it just does it. Ask: you get a card in the chat first. Deny: it never tries.">
        <div className={rowsCls}>
          {CAPS.map((c) => (
            <div key={c.key} className="flex flex-wrap items-center gap-3 py-4">
              <div className="min-w-[200px] flex-1">
                <div className="text-[15px] font-medium">{c.label}</div>
                <div className="mt-0.5 text-[13px] text-muted">{c.about}</div>
              </div>
              <PermSwitch label={c.label} value={f.permissions[c.key] ?? 'ask'} onChange={(p) => setPerm(c.key, p ?? 'ask')} />
            </div>
          ))}
          {connectorPerms.map((c) => (
            <div key={c.id} className="flex flex-wrap items-center gap-3 py-3 pl-6">
              <div className="min-w-[200px] flex-1 text-[14px]">
                {c.name} <span className={cx('font-mono text-[11.5px]', permTone(allConnectors))}>{f.permissions[`connector:${c.id}`] ? '' : `${allConnectors}, like all connectors`}</span>
              </div>
              <PermSwitch label={c.name} inherit="Same" value={f.permissions[`connector:${c.id}`] ?? null} onChange={(p) => setPerm(`connector:${c.id}`, p)} />
            </div>
          ))}
        </div>
      </Section>

      <Section
        title="Folders"
        sub="Files and commands work only inside these folders. With none, the agent has no file or command tools."
        actions={
          <Button
            size="sm"
            icon="folder"
            onClick={async () => {
              const p = await pickFolder();
              if (p && !f.folders.includes(p)) set({ folders: [...f.folders, p] });
            }}
          >
            Add folder
          </Button>
        }
      >
        {f.folders.length ? (
          <div className={rowsCls}>
            {f.folders.map((p) => (
              <div key={p} className="flex items-center gap-3 py-2.5">
                <Glyph name="folder" size={17} className="text-muted" />
                <span className="min-w-0 flex-1 truncate font-mono text-[12.5px]" title={p}>
                  {p}
                </span>
                <IconButton icon="close" label={`Remove ${p}`} size={28} glyph={14} onClick={() => set({ folders: f.folders.filter((x) => x !== p) })} />
              </div>
            ))}
          </div>
        ) : (
          <p className="border-y border-line py-4 text-[13.5px] text-muted">No folders yet, so this agent has no file or command tools. Add a folder to give it some.</p>
        )}
      </Section>

      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-6">
        <Button kind="primary" disabled={busy} onClick={() => void save()}>
          {isNew ? 'Create agent' : 'Save'}
        </Button>
        <Button kind="ghost" onClick={onClose}>
          Cancel
        </Button>
        <div className="flex-1" />
        {!isNew && initial!.id !== 'openbot' && (
          <Button kind="danger" icon={initial!.builtin ? 'retry' : 'trash'} onClick={() => void remove()} disabled={initial!.builtin && !initial!.changed}>
            {initial!.builtin ? 'Reset to built-in' : 'Delete agent'}
          </Button>
        )}
        {!isNew && initial!.id === 'openbot' && initial!.changed && (
          <Button kind="danger" icon="retry" onClick={() => void remove()}>
            Reset to built-in
          </Button>
        )}
      </div>
    </Screen>
  );
}

export function AgentsView() {
  const roles = useApp((s) => s.roles);
  const [editing, setEditing] = useState<Role | 'new' | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const importFile = async (f: File) => {
    try {
      const text = await f.text();
      const r = await api<Role>('/roles/import', { method: 'POST', headers: { 'content-type': 'text/yaml' }, body: text });
      await refreshRoles();
      toast(`${r.name} joined your agents. Mention @${r.id} in any chat.`);
    } catch (e) {
      fail(e);
    }
  };

  if (editing) return <AgentEditor key={editing === 'new' ? 'new' : editing.id} initial={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />;
  return (
    <Screen
      title="Agents"
      meta={`${roles.length} agents · 1 shared memory`}
      sub="Each agent has a job, a model, a personality, its own permissions and a private memory. All of them share one memory."
      actions={
        <>
          <input
            ref={file}
            type="file"
            accept=".yaml,.yml,text/yaml"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void importFile(f);
              e.target.value = '';
            }}
          />
          <Button icon="upload" onClick={() => file.current?.click()}>
            Import role file
          </Button>
          <Button kind="primary" icon="plus" onClick={() => setEditing('new')}>
            New agent
          </Button>
        </>
      }
    >
      <ul className={rowsCls}>
        {roles.map((r) => (
          <AgentRow key={r.id} r={r} onOpen={() => setEditing(r)} />
        ))}
      </ul>
      <p className="mt-6 max-w-[620px] text-[13.5px] leading-relaxed text-muted">Type @ and an agent’s name at the start of a message to hand that message to it, or anywhere in a message to have openbot ask it.</p>
    </Screen>
  );
}
