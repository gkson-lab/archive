// Every keyboard shortcut on one sheet (Ctrl /), read from the same table the key handler uses.
import { SHORTCUTS } from '../lib/keys.ts';
import { setState, useApp } from '../lib/store.ts';
import { Dialog } from './ui.tsx';

export function ShortcutsSheet() {
  const open = useApp((s) => s.shortcuts);
  return (
    <Dialog open={open} onClose={() => setState({ shortcuts: false })} title="Keyboard shortcuts">
      <dl className="divide-y divide-line border-y border-line">
        {SHORTCUTS.map((s) => (
          <div key={s.id} className="flex items-center justify-between gap-4 py-2.5">
            <dt className="text-[14px]">{s.label}</dt>
            <dd className="flex gap-1">
              {s.keys.split(' ').map((k) => (
                <kbd key={k} className="min-w-6 rounded-chip px-1.5 py-0.5 text-center font-mono text-[11.5px] text-muted shadow-[inset_0_0_0_1px_var(--line-2)]">
                  {k}
                </kbd>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}
