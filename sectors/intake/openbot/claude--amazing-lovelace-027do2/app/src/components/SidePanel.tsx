// The side panel beside a chat (Ctrl .): what the answers cited, the steps the agents took, the files in the chat
// and what was remembered. On a phone it rises from the bottom as a sheet.
import { useEffect } from 'react';
import { fileUrl } from '../lib/api.ts';
import { bytes, cx } from '../lib/format.ts';
import { keysFor } from '../lib/keys.ts';
import { useNarrow } from '../lib/look.ts';
import { setState, useApp, type PanelTab } from '../lib/store.ts';
import { openUrl } from '../lib/tauri.ts';
import type { TurnView } from '../lib/turns.ts';
import { Glyph } from './icons.tsx';
import { SourceRow, WorkItem } from './Turn.tsx';
import { IconButton } from './ui.tsx';

const TABS: { id: PanelTab; label: string }[] = [
  { id: 'sources', label: 'Sources' },
  { id: 'steps', label: 'Steps' },
  { id: 'files', label: 'Files' },
  { id: 'memory', label: 'Memory' },
];

/** The question a turn answered, shortened, as a heading for what belongs to it. */
function Question({ t }: { t: TurnView }) {
  const text = t.user?.content.trim() || 'Your message';
  return <div className="mb-1 mt-4 truncate px-3 text-[12px] font-medium text-faint first:mt-0">{text}</div>;
}

const Nothing = ({ children }: { children: React.ReactNode }) => <p className="px-3 py-2 text-[13px] leading-relaxed text-muted">{children}</p>;

function Body({ tab, turns }: { tab: PanelTab; turns: TurnView[] }) {
  if (tab === 'sources') {
    const with_ = turns.filter((t) => t.sources.length);
    if (!with_.length) return <Nothing>No sources yet. Turn on DeepSearch in the composer and the pages an answer cites are listed here.</Nothing>;
    return (
      <>
        {with_.map((t) => (
          <div key={t.key}>
            <Question t={t} />
            {t.sources.map((s) => (
              <SourceRow key={s.n} s={s} />
            ))}
          </div>
        ))}
      </>
    );
  }
  if (tab === 'steps') {
    const with_ = turns.filter((t) => t.items.length);
    if (!with_.length) return <Nothing>No steps yet. When an agent thinks, searches, runs a tool or hands work to another agent, each step is listed here.</Nothing>;
    return (
      <>
        {with_.map((t) => (
          <div key={t.key}>
            <Question t={t} />
            <ol className="grid gap-2 px-3 text-[13px] leading-relaxed">
              {t.items.map((it, i) => (
                <li key={i} className="flex gap-2.5" style={{ paddingLeft: it.depth * 14 }}>
                  <span className="w-4 shrink-0 pt-[2px] text-right font-mono text-[10.5px] text-faint">{i + 1}.</span>
                  <div className="min-w-0 flex-1">
                    <WorkItem it={it} turnAgent={t.agent} running={t.running} />
                  </div>
                </li>
              ))}
            </ol>
          </div>
        ))}
      </>
    );
  }
  if (tab === 'files') {
    const files = turns.flatMap((t) => (t.user?.meta.attachments ?? []).filter((a) => a.id > 0));
    if (!files.length) return <Nothing>No files in this chat. Attach images, PDFs or text files with the paper clip, or drop them on the chat.</Nothing>;
    return (
      <ul>
        {files.map((a) => (
          <li key={a.id}>
            <button type="button" onClick={() => void openUrl(fileUrl(a.id))} className="flex w-full items-center gap-2.5 rounded-[10px] px-3 py-2 text-left transition-colors hover:bg-surface-2" title={a.name}>
              <Glyph name={a.kind === 'image' ? 'image' : 'file'} size={15} className="shrink-0 text-sky" />
              <span className="min-w-0 flex-1 truncate text-[13px]">{a.name}</span>
              {a.size > 0 && <span className="shrink-0 font-mono text-[10.5px] text-faint">{bytes(a.size)}</span>}
            </button>
          </li>
        ))}
      </ul>
    );
  }
  const with_ = turns.filter((t) => t.memories.length);
  if (!with_.length) return <Nothing>Nothing remembered from this chat. When an agent saves a fact about you or your work, it shows here; see them all in Memory.</Nothing>;
  return (
    <>
      {with_.map((t) => (
        <div key={t.key}>
          <Question t={t} />
          <ul className="grid gap-1.5 px-3">
            {t.memories.map((m) => (
              <li key={m.id} className="text-[13px] leading-relaxed">
                {m.text} <span className="font-mono text-[10.5px] text-faint">{m.scope}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

export function SidePanel() {
  const tab = useApp((s) => s.panel);
  const turns = useApp((s) => s.turns);
  const narrow = useNarrow();
  const close = () => setState({ panel: null });

  useEffect(() => {
    if (!narrow || !tab) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && close();
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [narrow, tab]);

  if (!tab) return null;
  const counts: Record<PanelTab, number> = {
    sources: turns.reduce((n, t) => n + t.sources.length, 0),
    steps: turns.reduce((n, t) => n + t.items.length, 0),
    files: turns.reduce((n, t) => n + (t.user?.meta.attachments?.length ?? 0), 0),
    memory: turns.reduce((n, t) => n + t.memories.length, 0),
  };
  const panel = (
    <aside aria-label="Side panel" className={cx('flex flex-col bg-surface', narrow ? 'max-h-[72vh] rounded-t-[20px] shadow-float' : 'w-[320px] shrink-0 border-l border-line')}>
      <div className="flex items-center gap-1 border-b border-line px-2 py-2">
        <div role="tablist" aria-label="Side panel" className="flex min-w-0 flex-1 gap-0.5">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setState({ panel: t.id })}
              className={cx('flex h-8 items-center gap-1.5 rounded-[8px] px-2.5 text-[13px] transition-colors', tab === t.id ? 'bg-surface-2 font-medium text-ink' : 'text-muted hover:text-ink')}
            >
              {t.label}
              {counts[t.id] > 0 && <span className="font-mono text-[10.5px] text-faint">{counts[t.id]}</span>}
            </button>
          ))}
        </div>
        <IconButton icon="close" label={`Close the side panel (${keysFor('panel')})`} size={30} glyph={14} onClick={close} />
      </div>
      <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto p-2">
        <Body tab={tab} turns={turns} />
      </div>
    </aside>
  );
  if (!narrow) return panel;
  return (
    <>
      <button type="button" aria-label="Close the side panel" tabIndex={-1} className="fixed inset-0 z-40 bg-black/55" onClick={close} />
      <div role="dialog" aria-modal="true" aria-label="Side panel" className="fixed inset-x-0 bottom-0 z-50">
        {panel}
      </div>
    </>
  );
}
