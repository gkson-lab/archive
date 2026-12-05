// Comparing models: the same message goes to two or three models, which answer side by side. When it starts from a
// chat, each model sees that chat so far. "Keep this one" turns the chosen answer into the chat (in place of the one
// it started from) and drops the others; leaving without keeping drops them all.
import { useEffect, useMemo, useState } from 'react';
import { api, stream } from '../lib/api.ts';
import { cx, modelLabel, resolveRef } from '../lib/format.ts';
import { fail, getState, openChat, refreshChats, setState, useApp } from '../lib/store.ts';
import { LiveTurn, turnsFrom, type TurnView } from '../lib/turns.ts';
import type { Chat, Message } from '../lib/types.ts';
import { Glyph } from '../components/icons.tsx';
import { Turn } from '../components/Turn.tsx';
import { Button, IconButton, selectCls, Spinner, textareaCls } from '../components/ui.tsx';

/** One model's answer: followed live, then replaced by what the engine saved. */
function Column({ chat, onDone }: { chat: Chat; onDone: (id: string) => void }) {
  const models = useApp((s) => s.models);
  const [turn, setTurn] = useState<TurnView | null>(null);
  useEffect(() => {
    const ctl = new AbortController();
    const live = new LiveTurn(`cmp-${chat.id}`, null);
    let frame = 0;
    void stream(
      `/chats/${chat.id}/stream`,
      undefined,
      (e) => {
        live.apply(e);
        if (!frame)
          frame = requestAnimationFrame(() => {
            frame = 0;
            if (!ctl.signal.aborted) setTurn(live.view());
          });
      },
      ctl.signal,
    )
      .then(async () => {
        if (ctl.signal.aborted) return;
        const d = await api<{ messages: Message[] }>(`/chats/${chat.id}`);
        if (ctl.signal.aborted) return;
        cancelAnimationFrame(frame);
        setTurn(turnsFrom(d.messages).at(-1) ?? live.view());
        onDone(chat.id);
      })
      .catch((e) => !ctl.signal.aborted && fail(e));
    return () => {
      ctl.abort();
      cancelAnimationFrame(frame);
    };
  }, [chat.id, onDone]);
  const t = turn && { ...turn, user: null };
  return (
    <div className="min-w-0">
      <div className="mb-4 flex h-8 items-center gap-2 border-b border-line pb-2">
        <span className="truncate font-mono text-[12px] text-muted">{modelLabel(chat.model, models)}</span>
      </div>
      {t ? (
        <Turn t={t} last={false} />
      ) : (
        <p className="flex items-center gap-2 text-[13px] text-muted">
          <Spinner size={12} /> Waiting for its turn
        </p>
      )}
    </div>
  );
}

export function CompareView() {
  const group = useApp((s) => s.compareGroup);
  const from = useApp((s) => s.chatId);
  const source = useApp((s) => s.chats.find((c) => c.id === s.chatId));
  const models = useApp((s) => s.models);
  const draft = useApp((s) => s.draft);
  const ready = useMemo(() => (models?.models ?? []).filter((m) => m.ready), [models]);
  const first = resolveRef(source?.model ?? draft.model, models) ?? getState().settings['model.default'] ?? models?.default ?? ready[0]?.ref ?? '';
  const [picked, setPicked] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [chats, setChats] = useState<Chat[]>([]);
  const [done, setDone] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  // Start with the chat's model and the next ready one.
  useEffect(() => {
    if (picked.length || !ready.length) return;
    const a = first || ready[0]!.ref;
    const b = ready.find((m) => m.ref !== a)?.ref;
    setPicked(b ? [a, b] : [a]);
  }, [ready, first, picked.length]);

  // Leaving with answers nobody kept drops them.
  useEffect(
    () => () => {
      const g = getState().compareGroup;
      if (g) {
        setState({ compareGroup: null });
        void api(`/compare/${g}`, { method: 'DELETE' }).catch(() => {});
      }
    },
    [],
  );

  const onDone = useMemo(() => (id: string) => setDone((d) => (d.includes(id) ? d : [...d, id])), []);
  const distinct = new Set(picked.filter(Boolean)).size === picked.length && picked.length >= 2;

  const start = async () => {
    setBusy(true);
    try {
      const r = await api<{ group: string; chats: Chat[] }>('/compare', {
        method: 'POST',
        json: { text: text.trim(), models: picked, chatId: from ?? undefined, roleId: from ? undefined : draft.roleId, personaId: from ? undefined : (draft.personaId ?? undefined), think: draft.think, deepSearch: draft.deepSearch },
      });
      setChats(r.chats);
      setDone([]);
      setState({ compareGroup: r.group });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const keep = async (id: string) => {
    if (!group) return;
    try {
      const kept = await api<Chat>(`/compare/${group}/keep`, { method: 'POST', json: { chatId: id, replace: from ?? undefined } });
      setState({ compareGroup: null });
      await refreshChats();
      openChat(kept.id);
    } catch (e) {
      fail(e);
    }
  };

  const back = () => (from ? openChat(from) : openChat(null));

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-3">
        <IconButton icon="chevronLeft" label={from ? 'Back to the chat' : 'Back'} size={34} onClick={back} />
        <h1 className="min-w-0 flex-1 truncate text-[14px] font-medium">Compare models{source ? <span className="text-muted"> · {source.title}</span> : null}</h1>
        {group && (
          <Button size="sm" kind="ghost" onClick={back}>
            Keep none
          </Button>
        )}
      </header>

      {!group ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-[640px] px-6 py-10">
            <h2 className="title text-[24px]">Ask two or three models the same thing</h2>
            <p className="mt-2 text-[14px] leading-relaxed text-muted">
              {source ? `Each model sees “${source.title}” so far, then your message. Keep the answer you like; it takes the chat’s place.` : 'They answer side by side. Keep the answer you like as a new chat.'} Local models answer one after another.
            </p>
            <div className="mt-8 grid gap-3">
              {picked.map((m, i) => (
                <div key={i} className="flex items-center gap-2">
                  <span className="w-5 font-mono text-[11.5px] text-faint">{String.fromCharCode(65 + i)}</span>
                  <select className={cx(selectCls, 'min-w-0 flex-1')} value={m} aria-label={`Model ${String.fromCharCode(65 + i)}`} onChange={(e) => setPicked((p) => p.map((x, j) => (j === i ? e.target.value : x)))}>
                    {ready.map((r) => (
                      <option key={r.ref} value={r.ref}>
                        {r.label}
                        {r.local ? ' · on this PC' : ''}
                      </option>
                    ))}
                  </select>
                  {i === 2 && <IconButton icon="close" label="Remove" size={30} onClick={() => setPicked((p) => p.slice(0, 2))} />}
                </div>
              ))}
              {picked.length === 2 && ready.length > 2 && (
                <button type="button" onClick={() => setPicked((p) => [...p, ready.find((r) => !p.includes(r.ref))?.ref ?? ''])} className="flex items-center gap-2 self-start pl-7 text-[13px] text-muted hover:text-ink">
                  <Glyph name="plus" size={13} /> A third model
                </button>
              )}
              {ready.length < 2 && <p className="text-[13.5px] text-muted">Comparing needs two models that are ready. Download another in Models, or connect GPT or Claude.</p>}
            </div>
            <form
              className="mt-6"
              onSubmit={(e) => {
                e.preventDefault();
                if (text.trim() && distinct) void start();
              }}
            >
              <textarea
                className={cx(textareaCls, 'min-h-[110px]')}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    if (text.trim() && distinct) void start();
                  }
                }}
                placeholder="The message for every model"
                aria-label="The message for every model"
                autoFocus
              />
              <div className="mt-3 flex items-center justify-between gap-3">
                <span className="text-[12.5px] text-faint">{!distinct && picked.length >= 2 ? 'Pick different models.' : 'Enter sends.'}</span>
                <Button kind="primary" type="submit" disabled={busy || !text.trim() || !distinct}>
                  {busy ? <Spinner size={12} /> : `Ask ${picked.length === 3 ? 'all three' : 'both'}`}
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="border-b border-line px-6 py-4">
            <p className="mx-auto max-w-[1200px] whitespace-pre-wrap text-[14.5px] text-muted">{text}</p>
          </div>
          <div className={cx('mx-auto grid max-w-[1200px] gap-8 px-6 py-6', chats.length === 3 ? 'lg:grid-cols-3' : 'md:grid-cols-2')}>
            {chats.map((c) => (
              <div key={c.id} className="flex min-w-0 flex-col">
                <Column chat={c} onDone={onDone} />
                <div className="mt-5 border-t border-line pt-4">
                  <Button kind={done.length === chats.length ? 'primary' : 'secondary'} size="sm" icon="check" disabled={!done.includes(c.id)} onClick={() => void keep(c.id)}>
                    Keep this one
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
