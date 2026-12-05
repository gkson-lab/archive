// Memory: what the agents remember. Each agent has a private memory and every agent reads the shared one. Each item
// shows where it came from; you can edit it, delete it or share a private one with every agent.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api.ts';
import { cx, shortDate } from '../lib/format.ts';
import { ask, fail, openChat, toast, useApp } from '../lib/store.ts';
import type { MemoryItem } from '../lib/types.ts';
import { BotFace } from '../components/BotFace.tsx';
import { Glyph } from '../components/icons.tsx';
import { Button, Chip, Empty, IconButton, inputCls, rowsCls, Screen, selectCls, Spinner, textareaCls } from '../components/ui.tsx';

const SHARED = 'shared';

function Scope({ scope }: { scope: string }) {
  const role = useApp((s) => s.roles.find((r) => r.id === scope));
  if (scope === SHARED)
    return (
      <span className="inline-flex items-center gap-1.5 text-[12.5px] text-muted">
        <Glyph name="memory" size={14} className="text-accent-text" />
        Shared
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1.5 text-[12.5px] text-muted">
      {role && <BotFace look={role.look} size={16} />}
      {role?.name ?? scope}
    </span>
  );
}

function Row({ m, onChanged }: { m: MemoryItem; onChanged: () => void }) {
  const chats = useApp((s) => s.chats);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(m.text);
  const source = chats.find((c) => c.id === m.source_chat);
  const save = async () => {
    const t = text.trim();
    if (!t || t === m.text) return setEditing(false);
    try {
      await api(`/memory/${m.id}`, { method: 'PATCH', json: { text: t } });
      setEditing(false);
      onChanged();
    } catch (e) {
      fail(e);
    }
  };
  return (
    <div className="group py-4">
      {editing ? (
        <div className="space-y-2">
          <textarea autoFocus className={cx(textareaCls, 'min-h-[70px]')} value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && void save()} />
          <div className="flex gap-2">
            <Button size="sm" kind="primary" onClick={() => void save()}>
              Save
            </Button>
            <Button
              size="sm"
              kind="ghost"
              onClick={() => {
                setText(m.text);
                setEditing(false);
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <p className="max-w-[720px] text-[15px] leading-relaxed">{m.text}</p>
      )}
      <div className="mt-2 flex min-h-7 flex-wrap items-center gap-x-3.5 gap-y-1">
        <Scope scope={m.scope} />
        <span className="font-mono text-[11px] text-faint">{shortDate(m.updated_at)}</span>
        {source && (
          <button type="button" onClick={() => openChat(source.id)} className="max-w-[260px] truncate text-[12.5px] text-muted hover:text-ink hover:underline" title={`From “${source.title}”`}>
            from “{source.title}”
          </button>
        )}
        {!m.embedded && <span className="font-mono text-[11px] text-faint" title="Download nomic-embed-text in Models so recall finds meaning, not just matching words.">matched by words</span>}
        <div className="flex-1" />
        {!editing && (
          <div className="flex gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
            {m.scope !== SHARED && (
              <Button
                size="sm"
                kind="ghost"
                onClick={async () => {
                  try {
                    await api(`/memory/${m.id}/promote`, { method: 'POST' });
                    toast('Every agent can now recall this.');
                    onChanged();
                  } catch (e) {
                    fail(e);
                  }
                }}
              >
                Share with every agent
              </Button>
            )}
            <IconButton icon="edit" label="Edit" size={28} glyph={14} onClick={() => setEditing(true)} />
            <IconButton
              icon="trash"
              label="Delete"
              size={28}
              glyph={14}
              onClick={async () => {
                if (!(await ask({ title: 'Delete this memory?', text: `“${m.text.slice(0, 160)}${m.text.length > 160 ? '…' : ''}” won't be recalled again.`, ok: 'Delete', danger: true }))) return;
                try {
                  await api(`/memory/${m.id}`, { method: 'DELETE' });
                  onChanged();
                } catch (e) {
                  fail(e);
                }
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
}

export function MemoryView() {
  const roles = useApp((s) => s.roles);
  const [scope, setScope] = useState('all');
  const [items, setItems] = useState<MemoryItem[] | null>(null);
  const [q, setQ] = useState('');
  const [text, setText] = useState('');
  const [addTo, setAddTo] = useState(SHARED);

  const load = useCallback(async () => {
    try {
      setItems(await api<MemoryItem[]>(`/memory${scope === 'all' ? '' : `?scope=${encodeURIComponent(scope)}`}`));
    } catch (e) {
      fail(e);
      setItems([]);
    }
  }, [scope]);
  useEffect(() => {
    setItems(null);
    void load();
  }, [load]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (items ?? []).filter((m) => !needle || m.text.toLowerCase().includes(needle));
  }, [items, q]);

  const add = async () => {
    const t = text.trim();
    if (!t) return;
    try {
      const r = await api<MemoryItem & { updated?: boolean }>('/memory', { method: 'POST', json: { scope: addTo, text: t } });
      setText('');
      toast(r.updated ? 'That was close to something already remembered, so it was updated.' : 'Remembered.');
      void load();
    } catch (e) {
      fail(e);
    }
  };

  const filters = [{ id: 'all', label: 'Everything' }, { id: SHARED, label: 'Shared' }, ...roles.map((r) => ({ id: r.id, label: r.name }))];

  return (
    <Screen
      title="Memory"
      meta={items === null ? 'Memory' : scope === 'all' ? `${items.length} ${items.length === 1 ? 'memory' : 'memories'} · stays on this PC` : `${items.length} shown · stays on this PC`}
      sub="Before answering, an agent recalls from its own memory first, then from the shared one."
    >
      <div className="mb-12">
        <div className="label mb-1">Tell them something to remember</div>
        <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
          <input className={cx(inputCls, 'min-w-[240px] flex-1')} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void add()} placeholder="I prefer metric units and short answers." maxLength={1000} aria-label="Something to remember" />
          <select className={cx(selectCls, 'w-auto min-w-[180px]')} value={addTo} onChange={(e) => setAddTo(e.target.value)} aria-label="Who remembers it">
            <option value={SHARED}>Every agent (shared)</option>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                Only {r.name}
              </option>
            ))}
          </select>
          <Button kind="primary" disabled={!text.trim()} onClick={() => void add()}>
            Remember
          </Button>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Whose memories">
          {filters.map((f) => {
            const role = roles.find((r) => r.id === f.id);
            return (
              <Chip key={f.id} pressed={scope === f.id} onClick={() => setScope(f.id)} className={role ? 'pl-1.5' : ''}>
                {role && <BotFace look={role.look} size={20} />}
                {f.label}
              </Chip>
            );
          })}
        </div>
        <div className="flex-1" />
        <label className="flex h-9 w-60 items-center gap-2 border-b border-line-2 text-muted transition-colors focus-within:border-ink">
          <Glyph name="search" size={14} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a memory" aria-label="Find a memory" className="min-w-0 flex-1 bg-transparent text-[14px] text-ink placeholder:text-faint focus:outline-none" />
        </label>
      </div>

      {items === null ? (
        <div className="flex items-center gap-2 border-y border-line py-8 text-[13.5px] text-muted">
          <Spinner /> Loading the memories…
        </div>
      ) : shown.length ? (
        <div className={rowsCls}>
          {shown.map((m) => (
            <Row key={m.id} m={m} onChanged={() => void load()} />
          ))}
        </div>
      ) : (
        <Empty title={q ? `Nothing matches “${q}”` : 'Nothing remembered yet'}>
          {q ? 'Try other words.' : 'Agents save what matters as you chat (when their permission allows it), or add something above.'}
        </Empty>
      )}
    </Screen>
  );
}
