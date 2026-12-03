// An agent's face: the website's glossy bot, drawn as layered SVG from the five fields of a role's look (body, eyes,
// accent, finish, gear). Every face winks when hovered; only the big one on the empty screen blinks on its own and
// turns a little toward the cursor, so a screen full of agents stays still. Reduced motion stops all of that.
import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import type { Look } from '../lib/types.ts';
import { shade } from './icons.tsx';

const FINISH: Record<string, { gloss: number; spec: number; stops?: string[] }> = {
  gloss: { gloss: 0.4, spec: 0.85 },
  porcelain: { gloss: 0.28, spec: 0.5 },
  chrome: { gloss: 0.5, spec: 1, stops: ['#ffffff', '#c9ccd2', '#5d626c', '#e9ebef', '#8a8f99'] },
  matte: { gloss: 0.06, spec: 0 },
  glitter: { gloss: 0.36, spec: 0.8 },
  disco: { gloss: 0.3, spec: 0.9 },
  satin: { gloss: 0.2, spec: 0.35 },
  gold: { gloss: 0.45, spec: 0.95, stops: ['#fff3c4', '#f1d27a', '#c8962e', '#f6e2a0', '#9c6c18'] },
};

export const PROTOTYPE: Look = { body: '#0d0d0d', eyes: '#ff2a2a', accent: '#ff2a2a', finish: 'gloss', gear: 'prototype' };

export function BotFace({ look, size = 28, className, tilt = false, style, title }: { look: Look; size?: number; className?: string; tilt?: boolean; style?: CSSProperties; title?: string }) {
  const raw = useId().replace(/:/g, '');
  const u = (k: string) => `url(#${k}${raw})`;
  const id = (k: string) => `${k}${raw}`;
  const [wink, setWink] = useState(false);
  const ref = useRef<SVGSVGElement>(null);
  const f = FINISH[look.finish] ?? FINISH.gloss!;
  const square = look.gear === 'prototype';
  const body = look.body;

  useEffect(() => {
    if (!tilt) return;
    const reduced = () => document.documentElement.dataset.motion === 'reduced' || (document.documentElement.dataset.motion !== 'full' && matchMedia('(prefers-reduced-motion: reduce)').matches);
    const move = (e: PointerEvent) => {
      const el = ref.current;
      if (!el || reduced()) return;
      const r = el.getBoundingClientRect();
      const dx = Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / 500));
      const dy = Math.max(-1, Math.min(1, (e.clientY - (r.top + r.height / 2)) / 500));
      el.style.transform = `perspective(600px) rotateY(${dx * 8}deg) rotateX(${-dy * 8}deg)`;
    };
    window.addEventListener('pointermove', move);
    return () => window.removeEventListener('pointermove', move);
  }, [tilt]);

  const stops = f.stops ?? [shade(body, 0.32), body, shade(body, -0.45)];
  const eyeY = square ? 50 : 46;
  return (
    <svg
      ref={ref}
      viewBox="0 0 120 112"
      width={size}
      height={(size * 112) / 120}
      className={[className, tilt && 'bot-live'].filter(Boolean).join(' ') || undefined}
      style={{ transition: 'transform 300ms var(--ease-out)', overflow: 'visible', ...style }}
      onPointerEnter={() => {
        setWink(true);
        setTimeout(() => setWink(false), 700);
      }}
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
    >
      {title && <title>{title}</title>}
      <defs>
        <linearGradient id={id('h')} x1="20" y1="18" x2="100" y2="104" gradientUnits="userSpaceOnUse">
          {stops.map((s, i) => (
            <stop key={i} offset={i / (stops.length - 1)} stopColor={s} />
          ))}
        </linearGradient>
        <linearGradient id={id('a')} x1="0" y1="30" x2="0" y2="80" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor={shade(look.accent, 0.35)} />
          <stop offset="1" stopColor={shade(look.accent, -0.3)} />
        </linearGradient>
        <linearGradient id={id('g')} x1="0" y1="22" x2="0" y2="66" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#fff" stopOpacity={f.gloss} />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <radialGradient id={id('s')} cx="38" cy="32" r="16" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#fff" stopOpacity={f.spec} />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={id('face')} x1="0" y1="36" x2="0" y2="84" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#151924" />
          <stop offset="1" stopColor="#030407" />
        </linearGradient>
        <radialGradient id={id('sh')} cx="60" cy="106" r="40" gradientTransform="matrix(1 0 0 0.16 0 89)" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#000" stopOpacity="0.55" />
          <stop offset="1" stopColor="#000" stopOpacity="0" />
        </radialGradient>
        <filter id={id('glow')} x="-80%" y="-80%" width="260%" height="260%">
          <feGaussianBlur stdDeviation="3.2" />
        </filter>
        <clipPath id={id('c')}>
          <rect x="14" y="24" width="92" height="76" rx="30" />
        </clipPath>
        {look.finish === 'glitter' && (
          <pattern id={id('p')} width="9" height="9" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="3" r="0.9" fill="#fff" opacity="0.5" />
            <circle cx="6.5" cy="7" r="0.6" fill="#fff" opacity="0.35" />
          </pattern>
        )}
        {look.finish === 'disco' && (
          <pattern id={id('p')} width="10" height="10" patternUnits="userSpaceOnUse">
            <rect x="0.8" y="0.8" width="8.4" height="8.4" rx="1" fill="#fff" opacity="0.16" />
            <rect x="5.8" y="0.8" width="3.4" height="3.4" fill="#fff" opacity="0.3" />
          </pattern>
        )}
      </defs>

      <ellipse cx="60" cy="106" rx="40" ry="6.5" fill={u('sh')} />

      {/* Gear behind the head */}
      {look.gear === 'headset' && <path d="M14 58C14 26 35 12 60 12s46 14 46 46" fill="none" stroke={u('a')} strokeWidth="7" strokeLinecap="round" />}

      {/* Ear pods */}
      {[8, 112].map((x) => (
        <g key={x}>
          <rect x={x - 7} y="48" width="14" height="26" rx="7" fill={u('a')} />
          <rect x={x - 4} y="52" width="5" height="10" rx="2.5" fill="#fff" opacity="0.35" />
        </g>
      ))}

      {/* Head */}
      <rect x="14" y="24" width="92" height="76" rx="30" fill={u('h')} />
      <g clipPath={u('c')}>
        {(look.finish === 'glitter' || look.finish === 'disco') && <rect x="14" y="24" width="92" height="76" fill={u('p')} />}
        <rect x="14" y="24" width="92" height="76" fill={u('g')} />
        <ellipse cx="38" cy="34" rx="20" ry="10" transform="rotate(-20 38 34)" fill={u('s')} />
        <rect x="14" y="80" width="92" height="20" fill="#000" opacity="0.14" />
      </g>

      {/* Glass face */}
      <rect x="26" y="38" width="68" height="46" rx="17" fill={u('face')} />
      <path d="M33 44c8-3 46-3 54 0" stroke="#fff" strokeOpacity="0.14" strokeWidth="2.4" fill="none" strokeLinecap="round" />

      {/* Eyes, with their glow */}
      <g fill={look.eyes}>
        <g filter={u('glow')} opacity="0.75">
          {square ? (
            <>
              <rect x="40" y={eyeY} width="14" height="14" rx="2" />
              <rect x="66" y={eyeY} width="14" height="14" rx="2" />
            </>
          ) : (
            <>
              <rect x="43" y={eyeY} width="10" height="20" rx="5" />
              <rect x="67" y={eyeY} width="10" height="20" rx="5" />
            </>
          )}
        </g>
        {square ? (
          <>
            <rect className="bot-eye" x="40" y={eyeY} width="14" height="14" rx="2" />
            {wink ? <path d="M66 58l7-6 7 6" stroke={look.eyes} strokeWidth="3.6" fill="none" strokeLinecap="round" strokeLinejoin="round" /> : <rect className="bot-eye r" x="66" y={eyeY} width="14" height="14" rx="2" />}
          </>
        ) : (
          <>
            <rect className="bot-eye" x="43" y={eyeY} width="10" height="20" rx="5" />
            {wink ? <path d="M66 58q6-8 12 0" stroke={look.eyes} strokeWidth="4" fill="none" strokeLinecap="round" /> : <rect className="bot-eye r" x="67" y={eyeY} width="10" height="20" rx="5" />}
          </>
        )}
      </g>

      {/* Gear on top */}
      {look.gear === 'antenna' && (
        <g>
          <rect x="57.5" y="8" width="5" height="18" rx="2.5" fill={shade(body, -0.2)} />
          <circle cx="60" cy="8" r="6.5" fill={u('a')} />
          <circle cx="58" cy="6" r="2" fill="#fff" opacity="0.6" />
        </g>
      )}
      {look.gear === 'headset' && <path d="M112 70c0 14-12 22-28 22" fill="none" stroke={u('a')} strokeWidth="4.5" strokeLinecap="round" />}
      {look.gear === 'hardhat' && (
        <g>
          <path d="M22 34c0-20 17-30 38-30s38 10 38 30z" fill={u('a')} />
          <rect x="14" y="31" width="92" height="7" rx="3.5" fill={shade(look.accent, -0.2)} />
          <rect x="56" y="5" width="8" height="27" rx="3" fill="#fff" opacity="0.25" />
        </g>
      )}
      {look.gear === 'monocle' && (
        <g fill="none">
          <circle cx="72" cy="56" r="13" stroke="#e8c46a" strokeWidth="3.4" />
          <path d="M84 62c8 8 10 18 8 30" stroke="#e8c46a" strokeWidth="1.6" strokeDasharray="2 3" />
        </g>
      )}
      {look.gear === 'beret' && (
        <g>
          <ellipse cx="56" cy="24" rx="40" ry="11" transform="rotate(-8 56 24)" fill={u('a')} />
          <rect x="58" y="7" width="4" height="8" rx="2" fill={shade(look.accent, -0.3)} />
        </g>
      )}
      {look.gear === 'partyhat' && (
        <g>
          <path d="M60 -6l17 32H43z" fill={u('a')} />
          <path d="M51 12l17-7M47 20l25-10" stroke="#fff" strokeOpacity="0.7" strokeWidth="3" strokeLinecap="round" />
          <circle cx="60" cy="-6" r="5" fill="#fff" />
        </g>
      )}
      {look.gear === 'gradcap' && (
        <g>
          <path d="M60 2l40 15-40 15-40-15z" fill={u('a')} />
          <path d="M96 18v14" stroke="#ffcf4a" strokeWidth="2.4" strokeLinecap="round" />
          <circle cx="96" cy="34" r="3" fill="#ffcf4a" />
        </g>
      )}
      {look.gear === 'crown' && <path d="M32 26l6-20 12 12 10-16 10 16 12-12 6 20z" fill="#e8c46a" stroke="#a8741a" strokeWidth="1.5" strokeLinejoin="round" />}
      {look.gear === 'prototype' &&
        [20, 100].map((x) => (
          <g key={x}>
            <circle cx={x} cy="36" r="5" fill="#3a3a3a" />
            <path d={`M${x - 3} 36h6`} stroke="#111" strokeWidth="1.6" />
          </g>
        ))}
    </svg>
  );
}
