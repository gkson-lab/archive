// openbot's small building blocks, in the website's language: pill buttons whose fill wipes up on hover, chips with
// a hairline, a segmented switch with a sliding thumb, underlined fields, hairline rows instead of boxed cards, mono
// labels and condensed display titles. The accent marks the one main action on a screen; permission colors appear
// only on permission switches. See DESIGN.md.
import { forwardRef, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cx } from '../lib/format.ts';
import { dismissToast, useApp } from '../lib/store.ts';
import type { Perm } from '../lib/types.ts';
import { Glyph, type GlyphName } from './icons.tsx';

/* ---------- buttons ---------- */

type Kind = 'primary' | 'secondary' | 'ghost' | 'danger';

export function Button({ kind = 'secondary', size = 'md', icon, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: Kind; size?: 'sm' | 'md'; icon?: GlyphName }) {
  return (
    <button type="button" className={cx('btn', `btn-${kind}`, size === 'sm' && 'btn-sm', className)} {...rest}>
      {icon && <Glyph name={icon} size={size === 'sm' ? 13 : 15} strokeWidth={1.9} />}
      {children}
    </button>
  );
}

export function IconButton({ icon, label, size = 32, glyph = 16, active, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: GlyphName; label: string; size?: number; glyph?: number; active?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      style={{ width: size, height: size }}
      className={cx('inline-flex shrink-0 items-center justify-center rounded-full transition-colors disabled:opacity-40', active ? 'bg-surface-2 text-ink' : 'text-muted enabled:hover:bg-surface-2 enabled:hover:text-ink', className)}
      {...rest}
    >
      <Glyph name={icon} size={glyph} />
    </button>
  );
}

/** A pill with a hairline; `pressed` fills it with ink, as the website's chips do. */
export const Chip = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { pressed?: boolean }>(function Chip({ children, pressed, className, ...rest }, ref) {
  return (
    <button ref={ref} type="button" aria-pressed={pressed} className={cx('chip', className)} {...rest}>
      {children}
    </button>
  );
});

export function Spinner({ size = 14, className }: { size?: number; className?: string }) {
  return <span aria-hidden style={{ width: size, height: size }} className={cx('inline-block shrink-0 animate-spin rounded-full border-[1.6px] border-current border-r-transparent opacity-70', className)} />;
}

/** A state light, for real states only: connected, needs attention, failed, off. No glow, no pulse. */
export function Dot({ tone, className }: { tone: 'ok' | 'warn' | 'bad' | 'off' | 'busy' | 'accent'; className?: string }) {
  return <span aria-hidden className={cx('inline-block size-[7px] shrink-0 rounded-full', tone === 'ok' && 'bg-allow', tone === 'warn' && 'bg-ask', tone === 'bad' && 'bg-deny', tone === 'off' && 'bg-line-2', (tone === 'busy' || tone === 'accent') && 'bg-accent-text', className)} />;
}

export const Kbd = ({ children }: { children: ReactNode }) => <kbd className="rounded-chip px-1.5 font-mono text-[11px] text-muted shadow-[inset_0_0_0_1px_var(--line)]">{children}</kbd>;

/* ---------- popovers and menus ---------- */

type Placement = 'bottom-start' | 'bottom-end' | 'top-start' | 'top-end';

export function Popover({ anchor, open, onClose, children, placement = 'bottom-start', className }: { anchor: HTMLElement | null; open: boolean; onClose: () => void; children: ReactNode; placement?: Placement; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    if (!open || !anchor) {
      setPos(null);
      return;
    }
    const place = () => {
      const r = anchor.getBoundingClientRect();
      const el = ref.current;
      const w = el?.offsetWidth ?? 0;
      const h = el?.offsetHeight ?? 0;
      const up = placement.startsWith('top');
      let top = up ? r.top - h - 8 : r.bottom + 8;
      if (up && top < 8) top = r.bottom + 8;
      if (!up && top + h > innerHeight - 8) top = Math.max(8, r.top - h - 8);
      let left = placement.endsWith('end') ? r.right - w : r.left;
      left = Math.max(8, Math.min(left, innerWidth - w - 8));
      setPos({ left, top });
    };
    place();
    const ro = new ResizeObserver(place);
    if (ref.current) ro.observe(ref.current);
    addEventListener('resize', place);
    addEventListener('scroll', place, true);
    return () => {
      ro.disconnect();
      removeEventListener('resize', place);
      removeEventListener('scroll', place, true);
    };
  }, [open, anchor, placement]);

  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !anchor?.contains(t)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
        anchor?.focus();
      }
    };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('keydown', key, true);
    };
  }, [open, anchor, onClose]);

  if (!open) return null;
  return createPortal(
    <div ref={ref} role="menu" className={cx('rise fixed z-50 min-w-52 rounded-card bg-raised p-1.5 shadow-float', className)} style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999 }}>
      {children}
    </div>,
    document.body,
  );
}

export function Menu({ trigger, children, placement, className }: { trigger: (p: { ref: (el: HTMLElement | null) => void; open: boolean; toggle: () => void }) => ReactNode; children: ReactNode | ((close: () => void) => ReactNode); placement?: Placement; className?: string }) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      {trigger({ ref: setEl, open, toggle: () => setOpen((o) => !o) })}
      <Popover anchor={el} open={open} onClose={close} placement={placement} className={className}>
        {typeof children === 'function' ? children(close) : children}
      </Popover>
    </>
  );
}

export function MenuItem({ icon, children, sub, onClick, active, danger, hint, disabled }: { icon?: ReactNode; children: ReactNode; sub?: ReactNode; onClick?: () => void; active?: boolean; danger?: boolean; hint?: ReactNode; disabled?: boolean }) {
  return (
    <button type="button" role="menuitem" disabled={disabled} onClick={onClick} className={cx('flex w-full items-center gap-3 rounded-ctl px-2.5 py-2 text-left text-[13.5px] transition-colors enabled:hover:bg-surface-2 disabled:opacity-45', danger && 'enabled:hover:text-deny')}>
      {icon && <span className="flex w-5 shrink-0 justify-center text-muted">{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className={cx('block truncate', active && 'font-semibold')}>{children}</span>
        {sub && <span className="mt-0.5 block truncate text-[12px] text-muted">{sub}</span>}
      </span>
      {hint && <span className="shrink-0 font-mono text-[11px] text-faint">{hint}</span>}
      {active && <Glyph name="check" size={14} strokeWidth={2} className="shrink-0 text-accent-text" />}
    </button>
  );
}

export const MenuLabel = ({ children }: { children: ReactNode }) => <div className="label px-2.5 pb-1.5 pt-2">{children}</div>;
export const MenuSep = () => <div className="mx-2 my-1.5 h-px bg-line" />;

/* ---------- switches ---------- */

export function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={cx('relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors duration-300 disabled:opacity-40', on ? 'bg-ink' : 'shadow-[inset_0_0_0_1px_var(--line-2)]')}
    >
      <span className={cx('absolute left-0 top-[3px] size-4 rounded-full transition-[transform,background-color] duration-300 ease-[var(--ease-out)]', on ? 'translate-x-[19px] bg-bg' : 'translate-x-[3px] bg-muted')} />
    </button>
  );
}

/** The website's segmented switch: a pill with a hairline and a thumb that slides to the chosen option. */
function Seg<T extends string>({ value, options, onChange, label, size = 'md', thumb }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string; size?: 'sm' | 'md'; thumb: (v: T) => { fill: string; text: string } }) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; width: number } | null>(null);
  const at = options.findIndex((o) => o.value === value);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const place = () => {
      const b = el.querySelectorAll<HTMLButtonElement>('button')[at];
      setPos(b ? { left: b.offsetLeft, width: b.offsetWidth } : null);
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [at, options.length]);
  const t = thumb(value);
  return (
    <div ref={box} role="radiogroup" aria-label={label} className="relative inline-flex shrink-0 rounded-full p-[3px] shadow-[inset_0_0_0_1px_var(--line)]">
      {pos && at >= 0 && <span aria-hidden className={cx('absolute bottom-[3px] top-[3px] rounded-full transition-[left,width,background-color] duration-[450ms] ease-[var(--ease-out)]', t.fill)} style={{ left: pos.left, width: pos.width }} />}
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx('relative z-[1] rounded-full font-mono transition-colors duration-300', size === 'sm' ? 'h-6 px-2.5 text-[11.5px]' : 'h-7 px-3 text-[12.5px]', value === o.value ? t.text : 'text-muted hover:text-ink')}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

const INK = { fill: 'bg-ink', text: 'text-bg' };

export function Segmented<T extends string>({ value, options, onChange, label, size = 'md' }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string; size?: 'sm' | 'md' }) {
  return <Seg value={value} options={options} onChange={onChange} label={label} size={size} thumb={() => INK} />;
}

const PERM_THUMB: Record<string, { fill: string; text: string }> = {
  allow: { fill: 'bg-allow-fill', text: 'text-white' },
  ask: { fill: 'bg-ask-fill', text: 'text-[#1a1404]' },
  deny: { fill: 'bg-deny-fill', text: 'text-white' },
};

/** Allow, ask or deny. The thumb takes the permission's color, as on the website's agent builder. */
export function PermSwitch({ value, onChange, label, inherit }: { value: Perm | null; onChange: (p: Perm | null) => void; label: string; inherit?: string }) {
  const options: { value: string; label: string }[] = [...(inherit ? [{ value: 'inherit', label: inherit }] : []), { value: 'allow', label: 'Allow' }, { value: 'ask', label: 'Ask' }, { value: 'deny', label: 'Deny' }];
  return <Seg value={value ?? 'inherit'} options={options} onChange={(v) => onChange(v === 'inherit' ? null : (v as Perm))} label={label} size="sm" thumb={(v) => PERM_THUMB[v] ?? INK} />;
}

export function permTone(p: Perm): string {
  return p === 'allow' ? 'text-allow' : p === 'ask' ? 'text-ask' : 'text-deny';
}

/* ---------- forms: underlined, as on the website ---------- */

/** Component classes (index.css), so a width or size added next to them wins. */
export const inputCls = 'field';
export const selectCls = 'field field-select';
export const textareaCls = 'w-full rounded-[14px] bg-transparent px-3.5 py-3 text-[14.5px] leading-relaxed text-ink shadow-[inset_0_0_0_1px_var(--line-2)] transition-shadow placeholder:text-faint focus:shadow-[inset_0_0_0_1px_var(--ink)] focus:outline-none';

export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cx('block', className)}>
      <span className="label mb-1 block">{label}</span>
      {children}
      {hint && <span className="mt-2 block text-[12.5px] leading-relaxed text-muted">{hint}</span>}
    </label>
  );
}

/* ---------- dialogs ---------- */

export function Dialog({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>('input, textarea, select, button[data-autofocus]');
    (first ?? ref.current)?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('keydown', key, true);
      before?.focus?.();
    };
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 sm:p-6" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal aria-labelledby={id} tabIndex={-1} className={cx('rise flex max-h-[88vh] w-full flex-col rounded-[20px] bg-raised shadow-float outline-none', wide ? 'max-w-[660px]' : 'max-w-[460px]')}>
        <div className="flex items-start justify-between gap-3 px-6 pb-2 pt-5">
          <h2 id={id} className="title text-[22px]">
            {title}
          </h2>
          <IconButton icon="close" label="Close" size={30} onClick={onClose} className="-mr-2 -mt-1" />
        </div>
        <div className="min-h-0 overflow-y-auto px-6 pb-6 pt-1">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 px-6 pb-5">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog() {
  const c = useApp((s) => s.confirm);
  if (!c) return null;
  return (
    <Dialog
      open
      onClose={() => c.resolve(false)}
      title={c.title}
      footer={
        <>
          <Button kind="ghost" onClick={() => c.resolve(false)}>
            Cancel
          </Button>
          <Button kind={c.danger ? 'danger' : 'primary'} data-autofocus onClick={() => c.resolve(true)}>
            {c.ok}
          </Button>
        </>
      }
    >
      <p className="text-[14px] leading-relaxed text-muted">{c.text}</p>
    </Dialog>
  );
}

/* ---------- screens ---------- */

/** A screen: a mono line of real facts, a condensed display title, one line of what it is for, then its sections. */
export function Screen({ title, meta, sub, actions, children, width = 940 }: { title: string; meta?: ReactNode; sub?: ReactNode; actions?: ReactNode; children: ReactNode; width?: number }) {
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto px-5 pb-24 pt-16 sm:px-10 sm:pt-12" style={{ maxWidth: width }}>
        <header className="mb-12">
          {meta && <p className="label mb-4">{meta}</p>}
          <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-5">
            <h1 className="display text-[clamp(46px,6.4vw,76px)]">{title}</h1>
            {actions && <div className="flex flex-wrap gap-2 sm:pb-1.5">{actions}</div>}
          </div>
          {sub && <p className="mt-5 max-w-[600px] text-[16px] leading-relaxed text-muted">{sub}</p>}
        </header>
        {children}
      </div>
    </div>
  );
}

export function Section({ title, sub, actions, children, className }: { title: string; sub?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('mb-16', className)}>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="title text-[24px]">{title}</h2>
          {sub && <p className="mt-1.5 max-w-[620px] text-[13.5px] leading-relaxed text-muted">{sub}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

/** Hairline rows, the website's list: a line above each row and one under the last. */
export const rowsCls = 'divide-y divide-line border-y border-line';

/** An empty list: why it is empty, and the one action that fills it. */
export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="border-y border-line py-8">
      <p className="title text-[20px]">{title}</p>
      {children && <p className="mt-2 max-w-[520px] text-[13.5px] leading-relaxed text-muted">{children}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

const NOTICE_GLYPH = { info: { name: 'info', cls: 'text-muted' }, warn: { name: 'warning', cls: 'text-ask' }, bad: { name: 'warning', cls: 'text-deny' } } as const;

export function Notice({ tone = 'info', children, action }: { tone?: 'info' | 'warn' | 'bad'; children: ReactNode; action?: ReactNode }) {
  const g = NOTICE_GLYPH[tone];
  return (
    <div role={tone === 'info' ? undefined : 'status'} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[14px] bg-surface px-4 py-3 text-[13.5px] shadow-[inset_0_0_0_1px_var(--line)]">
      <Glyph name={g.name} size={16} className={cx('shrink-0', g.cls)} />
      <div className="min-w-0 flex-1 leading-relaxed">{children}</div>
      {action}
    </div>
  );
}

/* ---------- toasts: the website's ink pill ---------- */

export function Toasts() {
  const toasts = useApp((s) => s.toasts);
  if (!toasts.length) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-[60] flex flex-col items-center gap-2 px-4" aria-live="polite">
      {toasts.map((t) => {
        const error = t.kind === 'error';
        return (
          <div key={t.id} className={cx('rise pointer-events-auto flex max-w-[600px] items-center gap-3 rounded-full py-2 pl-5 pr-2 text-[13.5px] font-medium shadow-[0_20px_60px_rgb(0_0_0/0.45)]', error ? 'bg-raised text-ink shadow-[inset_0_0_0_1px_var(--color-deny),0_20px_60px_rgb(0_0_0/0.45)]' : 'bg-ink text-bg')}>
            {error && <Glyph name="warning" size={15} className="-ml-1 shrink-0 text-deny" />}
            <span className="min-w-0 flex-1 leading-snug">{t.text}</span>
            {t.action && (
              <button
                type="button"
                onClick={() => {
                  t.action!.run();
                  dismissToast(t.id);
                }}
                className="shrink-0 font-semibold underline underline-offset-[3px]"
              >
                {t.action.label}
              </button>
            )}
            <button type="button" aria-label="Dismiss" title="Dismiss" onClick={() => dismissToast(t.id)} className="grid size-7 shrink-0 place-items-center rounded-full opacity-60 transition-opacity hover:opacity-100">
              <Glyph name="close" size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

function copyOld(text: string): boolean {
  const t = document.createElement('textarea');
  t.value = text;
  t.setAttribute('readonly', '');
  t.style.position = 'fixed';
  t.style.opacity = '0';
  document.body.appendChild(t);
  t.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  t.remove();
  return ok;
}

/** Copies text and shows a check for a moment. */
export function useCopy(): [boolean, (text: string) => void] {
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return [
    done,
    (text: string) => {
      const shown = () => {
        setDone(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setDone(false), 1400);
      };
      // The clipboard API only exists on https and localhost; over the tailnet (plain http) the old way still works.
      if (navigator.clipboard && window.isSecureContext) void navigator.clipboard.writeText(text).then(shown, () => copyOld(text) && shown());
      else if (copyOld(text)) shown();
    },
  ];
}
