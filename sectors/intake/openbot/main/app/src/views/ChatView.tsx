// The chat screen. An empty chat puts one big composer under the greeting in the middle of the screen; after the
// first message it slides to the bottom and stays there. A turn streams in from the engine and, when it's done, is
// replaced by what the engine saved, so what you see is always what the agent will remember.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api, fileUrl, stream } from '../lib/api.ts';
import { cx, greeting, resolveRef } from '../lib/format.ts';
import { ask, fail, getState, openChat, refreshChats, refreshRoles, setState, useApp } from '../lib/store.ts';
import { LiveTurn, turnsFrom, type TurnView } from '../lib/turns.ts';
import type { Chat, EngineEvent, Message } from '../lib/types.ts';
import { BotFace } from '../components/BotFace.tsx';
import { Composer, fileKind, type ComposerHandle } from '../components/Composer.tsx';
import { Glyph } from '../components/icons.tsx';
import { OPENBOT_LOOK, useNarrow } from '../components/Sidebar.tsx';
import { Turn } from '../components/Turn.tsx';
import { IconButton, Spinner } from '../components/ui.tsx';

interface ChatData {
  chat: Chat;
  messages: Message[];
}

const STARTERS: Record<string, string[]> = {
  openbot: ['Explain how a GPU runs a language model', 'Plan a relaxed weekend in Lisbon', '@researcher What changed in the latest Ollama release?'],
  coder: ['Find the bug in this function', 'Write tests for the folder I gave you', 'Explain this error message'],
  planner: ['Turn my goal into a two-week plan', 'Break this project into steps', 'What should I do first today?'],
  researcher: [
    'Compare the popular ways to run models locally',
    'What do studies say about four-day work weeks?',
    'Summarize recent news on solid-state batteries',
  ],
  writer: ['Tighten this paragraph', 'Draft a friendly follow-up email', 'Give me five titles for this post'],
};

const toUpload = (f: File) =>
  new Promise<{ name: string; mime: string; data: string }>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () =>
      resolve({
        name: f.name,
        mime: f.type || 'application/octet-stream',
        data: String(r.result).split(',')[1] ?? '',
      });
    r.onerror = () => reject(r.error ?? new Error(`${f.name} couldn't be read.`));
    r.readAsDataURL(f);
  });

function optimistic(text: string, files: File[]): Message {
  return {
    id: -1,
    role: 'user',
    content: text,
    context: null,
    reasoning: null,
    tool_calls: null,
    tool_call_id: null,
    meta: {
      attachments: files.map((f, i) => ({
        id: -(i + 1),
        name: f.name,
        mime: f.type,
        kind: (fileKind(f) ?? 'other') as 'image' | 'text' | 'pdf' | 'other',
        size: f.size,
      })),
    },
    created_at: new Date().toISOString(),
  };
}

const reducedMotion = () => document.documentElement.dataset.motion === 'reduced' || matchMedia('(prefers-reduced-motion: reduce)').matches;

export function ChatView() {
  const chatId = useApp((s) => s.chatId);
  const draft = useApp((s) => s.draft);
  const roles = useApp((s) => s.roles);
  const models = useApp((s) => s.models);
  const userName = useApp((s) => s.settings['user.name']);
  const defaultModel = useApp((s) => s.settings['model.default']);
  const [data, setData] = useState<ChatData | null>(null);
  const [live, setLive] = useState<TurnView | null>(null);
  const [loading, setLoading] = useState(false);
  const [early, setEarly] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [away, setAway] = useState(false);
  const composer = useRef<ComposerHandle>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const lastTop = useRef<number | null>(null);
  const stick = useRef(true);
  const ctl = useRef<AbortController | null>(null);
  const own = useRef<string | null>(null);
  const frame = useRef(0);
  const drags = useRef(0);

  const busy = !!live?.running;
  const roleId = data?.chat.role_id ?? draft.roleId;
  const role = roles.find((r) => r.id === roleId);
  const personaId = data?.chat.persona_id ?? draft.personaId ?? role?.persona ?? 'default';
  const model = data?.chat.model ?? draft.model ?? resolveRef(role?.model, models) ?? defaultModel ?? models?.default ?? null;
  const centered = !chatId && !data && !live;
  const narrow = useNarrow();

  /** Follows one turn's events until it ends, then shows what the engine saved. */
  const runTurn = useCallback(
    async (id: string, open: (on: (e: EngineEvent) => void, signal: AbortSignal) => Promise<void>, user: Message | null): Promise<LiveTurn | null> => {
      ctl.current?.abort();
      const c = new AbortController();
      ctl.current = c;
      const b = new LiveTurn(`live-${Date.now()}`, user);
      stick.current = true;
      setLive(b.view());
      const push = () => {
        if (frame.current) return;
        frame.current = requestAnimationFrame(() => {
          frame.current = 0;
          if (ctl.current === c) setLive(b.view());
        });
      };
      try {
        await open((e) => {
          b.apply(e);
          push();
          if (e.type === 'start') void refreshChats().catch(() => {});
          if (e.type === 'role_changed') void refreshRoles().catch(() => {});
        }, c.signal);
      } catch (e) {
        if (ctl.current === c) {
          ctl.current = null;
          setLive(null);
        }
        throw e;
      }
      if (c.signal.aborted || ctl.current !== c) return null;
      const fresh = await api<ChatData>(`/chats/${id}`).catch(() => null);
      if (ctl.current !== c) return null;
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      ctl.current = null;
      if (fresh) {
        setData({ chat: fresh.chat, messages: fresh.messages });
        setLive(null);
      } else setLive(b.view());
      void refreshChats().catch(() => {});
      return b;
    },
    [],
  );

  // Opening a chat: load it, and follow its answer if one is still being written.
  useEffect(() => {
    setEarly(null);
    if (!chatId) {
      ctl.current?.abort();
      ctl.current = null;
      setData(null);
      setLive(null);
      requestAnimationFrame(() => composer.current?.focus());
      return;
    }
    if (own.current === chatId) {
      own.current = null;
      return;
    }
    ctl.current?.abort();
    ctl.current = null;
    setLive(null);
    stick.current = true;
    let dead = false;
    setLoading(true);
    api<ChatData & { running: boolean }>(`/chats/${chatId}`)
      .then((d) => {
        if (dead) return;
        setData({ chat: d.chat, messages: d.messages });
        if (d.running) void runTurn(chatId, (on, signal) => stream(`/chats/${chatId}/stream`, undefined, on, signal), null).catch(fail);
      })
      .catch((e) => {
        if (dead) return;
        fail(e);
        openChat(null);
      })
      .finally(() => !dead && setLoading(false));
    return () => {
      dead = true;
    };
  }, [chatId, runTurn]);

  // Leaving the chat screen stops following (the answer carries on in the engine).
  useEffect(
    () => () => {
      ctl.current?.abort();
      cancelAnimationFrame(frame.current);
    },
    [],
  );

  const send = async (text: string, files: File[]) => {
    setEarly(null);
    const s = getState();
    let id = s.chatId;
    try {
      if (!id) {
        const c = await api<Chat>('/chats', {
          method: 'POST',
          json: {
            roleId: s.draft.roleId,
            personaId: s.draft.personaId ?? undefined,
            model: s.draft.model ?? undefined,
          },
        });
        own.current = c.id;
        id = c.id;
        setData({ chat: c, messages: [] });
        setState({ chatId: c.id });
      }
      const attachments = files.length ? await Promise.all(files.map(toUpload)) : undefined;
      const body = {
        text,
        think: s.draft.think,
        deepSearch: s.draft.deepSearch,
        attachments,
      };
      const target = id;
      const b = await runTurn(target, (on, signal) => stream(`/chats/${target}/messages`, body, on, signal), optimistic(text, files));
      if (b && !b.started && b.view().error) {
        // Nothing was saved, so the message goes back in the composer to send again.
        setEarly(b.view().error);
        composer.current?.restore(text, files);
      }
    } catch (e) {
      composer.current?.restore(text, files);
      fail(e);
    }
  };

  const retry = async () => {
    if (!data || busy) return;
    const lastUser = [...data.messages].reverse().find((m) => m.role === 'user');
    if (!lastUser) return;
    setEarly(null);
    const id = data.chat.id;
    try {
      await runTurn(id, (on, signal) => stream(`/chats/${id}/retry`, { think: getState().draft.think }, on, signal), lastUser);
    } catch (e) {
      fail(e);
    }
  };

  const edit = async (m: Message) => {
    if (!data || busy) return;
    const later = data.messages.some((x) => x.id > m.id && x.role === 'user');
    const ok = await ask({
      title: 'Edit this message?',
      text: `The message${later ? ', its answer and everything after them are' : ' and its answer are'} removed, and the text goes back in the composer so you can change it and send it again.`,
      ok: 'Edit',
    });
    if (!ok) return;
    try {
      const files = await Promise.all(
        (m.meta.attachments ?? []).map(async (a) => {
          const r = await fetch(fileUrl(a.id));
          return new File([await r.blob()], a.name, { type: a.mime });
        }),
      ).catch(() => [] as File[]);
      await api(`/chats/${data.chat.id}/messages/${m.id}`, {
        method: 'DELETE',
      });
      setData((d) => d && { ...d, messages: d.messages.filter((x) => x.id < m.id) });
      composer.current?.restore(m.content, files);
    } catch (e) {
      fail(e);
    }
  };

  const stop = () => {
    if (data) void api(`/chats/${data.chat.id}/stop`, { method: 'POST' }).catch(fail);
  };

  const change = async (patch: { roleId?: string; personaId?: string; model?: string }) => {
    if (!data) {
      setState((s) => ({
        draft: {
          ...s.draft,
          ...(patch.roleId ? { roleId: patch.roleId, personaId: null, model: null } : {}),
          ...(patch.personaId ? { personaId: patch.personaId } : {}),
          ...(patch.model ? { model: patch.model } : {}),
        },
      }));
      return;
    }
    try {
      const chat = await api<Chat>(`/chats/${data.chat.id}`, {
        method: 'PATCH',
        json: patch,
      });
      setData((d) => d && { ...d, chat });
      void refreshChats().catch(() => {});
    } catch (e) {
      fail(e);
    }
  };

  // The live turn replaces the saved messages from its own question on.
  const cut = live?.user && live.user.id > 0 ? live.user.id : null;
  const turns = useMemo(() => {
    const msgs = data ? (cut ? data.messages.filter((m) => m.id < cut) : data.messages) : [];
    return turnsFrom(msgs);
  }, [data, cut]);
  const all = live ? [...turns, live] : turns;

  // Stay at the bottom while an answer streams, unless the person scrolled up to read.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current && !centered) el.scrollTop = el.scrollHeight;
  }, [live, data, centered]);

  // The composer slides from the middle to the bottom (FLIP).
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top;
    if (lastTop.current !== null && Math.abs(lastTop.current - top) > 4 && !reducedMotion()) {
      el.animate([{ transform: `translateY(${lastTop.current - top}px)` }, { transform: 'translateY(0)' }], {
        duration: 320,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      });
    }
    lastTop.current = top;
  });

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    setAway(!stick.current);
  };

  const hasFiles = (e: React.DragEvent) => [...e.dataTransfer.types].includes('Files');

  return (
    <div
      className={cx('relative flex h-full flex-col', centered && 'overflow-y-auto')}
      onDragEnter={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        drags.current++;
        setDragging(true);
      }}
      onDragOver={(e) => hasFiles(e) && e.preventDefault()}
      onDragLeave={(e) => {
        if (!hasFiles(e)) return;
        if (--drags.current <= 0) {
          drags.current = 0;
          setDragging(false);
        }
      }}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        drags.current = 0;
        setDragging(false);
        composer.current?.addFiles([...e.dataTransfer.files]);
      }}
    >
      {!centered && (
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-5">
          <h1 className="min-w-0 flex-1 truncate pl-12 text-[14px] font-medium min-[761px]:pl-0">{data?.chat.title ?? 'New chat'}</h1>
          {loading && <Spinner className="text-muted" />}
        </header>
      )}

      <div ref={scroller} onScroll={onScroll} className={cx(centered ? 'mt-auto flex-none pt-16' : 'min-h-0 flex-1 overflow-y-auto')}>
        {centered ? (
          <div className="mx-auto mb-10 flex max-w-[800px] flex-col items-center px-6 text-center">
            <BotFace look={role?.look ?? OPENBOT_LOOK} size={narrow ? 72 : 96} tilt title={role?.name} />
            <h1 className="display mt-8 text-[clamp(46px,6.4vw,84px)]">
              <em>{greeting(userName)}.</em> {!role || role.id === 'openbot' ? 'What’s next?' : `Ask ${role.name}.`}
            </h1>
            <p className="mt-5 max-w-[540px] text-[16px] leading-relaxed text-muted">
              {!role || role.id === 'openbot' ? 'Local models keep everything on this PC. Type @ to hand a message to another agent.' : role.job}
            </p>
          </div>
        ) : (
          <div className="mx-auto max-w-[780px] space-y-10 px-4 pb-10 pt-8 sm:px-6">
            {all.map((t, i) => (
              <Turn key={t.key} t={t} last={i === all.length - 1} onRetry={!busy ? retry : undefined} onEdit={!busy ? edit : undefined} />
            ))}
            {!loading && data && !all.length && (
              <p className="pt-10 text-center text-[13.5px] text-muted">This chat has no messages yet. Write one below to start it.</p>
            )}
          </div>
        )}
      </div>

      {/* Centered by auto margins, so a short window scrolls instead of cutting the greeting off. */}
      <div className={cx('relative shrink-0 px-3 sm:px-6', centered ? 'mb-auto pb-[10vh]' : 'pb-3 sm:pb-5')}>
        {away && !centered && (
          <button
            type="button"
            onClick={() => {
              stick.current = true;
              setAway(false);
              scroller.current?.scrollTo({
                top: scroller.current.scrollHeight,
                behavior: reducedMotion() ? 'auto' : 'smooth',
              });
            }}
            className="rise absolute -top-12 left-1/2 flex size-9 -translate-x-1/2 items-center justify-center rounded-full bg-raised text-muted shadow-float hover:text-ink"
            aria-label="Jump to the latest"
          >
            <Glyph name="chevronDown" size={16} />
          </button>
        )}
        <div ref={box} className="mx-auto max-w-[780px]">
          {early && (
            <div role="alert" className="mb-3 flex items-start gap-3 rounded-[14px] bg-surface px-4 py-3 text-[13.5px] shadow-[inset_0_0_0_1px_var(--line)]">
              <Glyph name="warning" size={16} className="mt-0.5 shrink-0 text-deny" />
              <span className="min-w-0 flex-1 leading-relaxed">{early} Your message is back in the composer; send it again when you're ready.</span>
              <IconButton icon="close" label="Dismiss" size={24} glyph={13} onClick={() => setEarly(null)} />
            </div>
          )}
          <Composer
            ref={composer}
            centered={centered}
            running={busy}
            roleId={roleId}
            personaId={personaId}
            model={model}
            onSend={send}
            onStop={stop}
            onChange={change}
          />
          {centered ? (
            <ol className="mt-6 border-t border-line" aria-label="Ideas to start with">
              {(STARTERS[roleId] ?? STARTERS.openbot!).map((s, i) => (
                <li key={s} className="border-b border-line">
                  <button
                    type="button"
                    onClick={() => composer.current?.setText(s)}
                    className="group flex w-full items-center gap-4 px-1 py-3 text-left text-[14.5px] text-muted transition-colors hover:text-ink"
                  >
                    <span className="w-6 shrink-0 font-mono text-[11.5px] text-faint">0{i + 1}</span>
                    <span className="min-w-0 flex-1 truncate">{s}</span>
                    <Glyph name="plus" size={14} className="shrink-0 opacity-0 transition-opacity group-hover:opacity-100" />
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-2.5 text-center text-[11.5px] text-faint">Agents can be wrong. Check what matters.</p>
          )}
        </div>
      </div>

      {dragging && (
        <div className="pointer-events-none absolute inset-3 z-30 flex items-center justify-center rounded-composer bg-bg/85 shadow-[inset_0_0_0_1px_var(--accent-text)]">
          <div className="text-center">
            <Glyph name="upload" size={28} className="mx-auto text-accent-text" />
            <p className="mt-2 font-medium">Drop files to attach them</p>
            <p className="text-[13px] text-muted">Images, PDFs and text files, up to 20 MB each</p>
          </div>
        </div>
      )}
    </div>
  );
}
