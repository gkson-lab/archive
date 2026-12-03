// The tailnet dots: a 3×3 grid of dots that lights up, rippling out from the middle, when openbot is using Tailscale.
// This PC serves your other devices, or this device reaches openbot over the tailnet, or the models run on another PC
// there. It is openbot's own drawing in the spirit of a network of devices, not Tailscale's logo.
import { useEffect, useRef, useState } from 'react';
import { cx } from '../lib/format.ts';
import { setState, useApp } from '../lib/store.ts';

/** True for addresses and names on a tailnet: 100.64.0.0/10, MagicDNS names. */
export function isTailnetUrl(u: string | null | undefined): boolean {
  if (!u) return false;
  try {
    const h = new URL(u).hostname;
    const m = /^100\.(\d{1,3})\./.exec(h);
    return (!!m && Number(m[1]) >= 64 && Number(m[1]) <= 127) || h.endsWith('.ts.net') || (!h.includes('.') && h !== 'localhost');
  } catch {
    return false;
  }
}

/** Whether openbot uses Tailscale right now, and how, in words. */
export function useTailnet(): { active: boolean; reasons: string[] } {
  const viaTailnet = useApp((s) => !!s.health?.viaTailnet);
  const ollamaUrl = useApp((s) => (s.health?.ollama.remote ? s.health.ollama.url : null));
  const serving = useApp((s) => (s.remote?.listening ? (s.remote.urls[0] ?? '') : null));
  const reasons: string[] = [];
  if (viaTailnet) reasons.push('This device reaches openbot over your tailnet.');
  if (serving !== null) reasons.push(`Your other devices can open openbot at ${serving}.`);
  if (ollamaUrl && isTailnetUrl(ollamaUrl)) reasons.push(`The models run on ${new URL(ollamaUrl).hostname} over your tailnet.`);
  return { active: reasons.length > 0, reasons };
}

/** The grid itself. Mount it again (a new key) to play the light-up. */
export function TailnetDots({ size = 16, active = true, className }: { size?: number; active?: boolean; className?: string }) {
  const cell = size / 3;
  const dots: { x: number; y: number; d: number }[] = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) dots.push({ x: cell * c + cell / 2, y: cell * r + cell / 2, d: Math.abs(r - 1) + Math.abs(c - 1) });
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className={cx('tn shrink-0', active && 'tn-on', className)} aria-hidden>
      {dots.map((p) => (
        <circle key={`${p.x}-${p.y}`} className="tn-dot" cx={p.x} cy={p.y} r={cell * 0.3} style={{ ['--d' as string]: p.d }} />
      ))}
    </svg>
  );
}

/** Plays the light-up whenever Tailscale comes into use. */
export function useBurst(active: boolean): number {
  const [n, setN] = useState(0);
  const was = useRef(false);
  useEffect(() => {
    if (active && !was.current) setN((x) => x + 1);
    was.current = active;
  }, [active]);
  return n;
}

/** The sidebar's tailnet light: shown only while Tailscale is in use. */
export function TailnetBadge({ folded }: { folded: boolean }) {
  const { active, reasons } = useTailnet();
  const burst = useBurst(active);
  if (!active) return null;
  const label = 'On your tailnet';
  return (
    <button
      type="button"
      onClick={() => setState({ view: 'settings' })}
      title={`${label}\n${reasons.join('\n')}`}
      aria-label={`${label}. ${reasons.join(' ')}`}
      className={cx('flex items-center gap-3 rounded-full text-[13.5px] text-muted transition-colors hover:bg-surface-2/60 hover:text-ink', folded ? 'size-10 justify-center' : 'h-9 w-full px-3.5')}
    >
      <span className="grid size-[17px] place-items-center text-accent-text">
        <TailnetDots key={burst} size={folded ? 19 : 16} />
      </span>
      {!folded && <span className="flex-1 truncate text-left">{label}</span>}
    </button>
  );
}
