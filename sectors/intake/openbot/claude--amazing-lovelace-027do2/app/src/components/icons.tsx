// openbot's icons. Semi-3D icons are layered SVG lit from the top left: a gradient body, a gloss band and a specular
// spot clipped to the body, a shade at its foot, and a soft contact shadow. Every icon shares the same light, so
// they read as one set. Small chrome (close, copy, chevrons) uses the line glyphs at the bottom of this file.
import { useId, type ReactNode, type SVGProps } from 'react';

/** Mixes a hex color toward white (t > 0) or black (t < 0). */
export function shade(hex: string, t: number): string {
  const n = hex.replace('#', '');
  const full = n.length === 3 ? n.replace(/./g, (c) => c + c) : n.padEnd(6, '0').slice(0, 6);
  const c = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
  const to = t > 0 ? 255 : 0;
  const k = Math.abs(t);
  return `#${c.map((v) => Math.round(v + (to - v) * k).toString(16).padStart(2, '0')).join('')}`;
}

interface Def {
  color: string;
  body: ReactNode;
  detail?: ReactNode;
  /** Details drawn over the edge of the body (a ring around a globe, a sparkle in a lens). */
  free?: boolean;
  /** Drawn as a thick stroke rather than a filled shape (the paper clip). */
  stroke?: boolean;
}

const W = 'rgba(255,255,255,0.92)';

function gear(): string {
  const teeth = 8;
  const pts: string[] = [];
  for (let i = 0; i < teeth * 4; i++) {
    const a = (i / (teeth * 4)) * Math.PI * 2 - Math.PI / 2;
    const r = i % 4 === 0 || i % 4 === 1 ? 12 : 9.3;
    pts.push(`${(16 + Math.cos(a) * r).toFixed(2)} ${(15.5 + Math.sin(a) * r).toFixed(2)}`);
  }
  return `M${pts.join('L')}Z M16 11.3a4.2 4.2 0 1 0 0 8.4 4.2 4.2 0 0 0 0-8.4z`;
}
const GEAR = gear();

export const ICONS = {
  chat: {
    color: '#ff8000',
    body: <path d="M9 5h14a5 5 0 0 1 5 5v8a5 5 0 0 1-5 5h-8l-6 5v-5.2A5 5 0 0 1 4 18v-8a5 5 0 0 1 5-5z" />,
    detail: (
      <g fill={W}>
        <circle cx="11" cy="14" r="1.7" />
        <circle cx="16" cy="14" r="1.7" />
        <circle cx="21" cy="14" r="1.7" />
      </g>
    ),
  },
  agents: {
    color: '#8a6bff',
    body: (
      <>
        <rect x="5" y="9" width="22" height="18" rx="7" />
        <rect x="15" y="4.5" width="2" height="5" rx="1" />
        <circle cx="16" cy="4.6" r="2.3" />
      </>
    ),
    detail: (
      <>
        <rect x="8.5" y="13" width="15" height="10" rx="4" fill="#07080d" opacity="0.92" />
        <rect x="11.6" y="15.4" width="2.6" height="5" rx="1.3" fill="#d6e1ff" />
        <rect x="17.8" y="15.4" width="2.6" height="5" rx="1.3" fill="#d6e1ff" />
      </>
    ),
  },
  memory: {
    color: '#ff6fae',
    body: (
      <>
        <circle cx="11.5" cy="11.5" r="5.5" />
        <circle cx="20.5" cy="11.5" r="5.5" />
        <circle cx="10.2" cy="18.8" r="5.2" />
        <circle cx="21.8" cy="18.8" r="5.2" />
        <rect x="10" y="10" width="12" height="13" rx="4" />
      </>
    ),
    detail: (
      <g stroke="rgba(60,0,30,0.28)" strokeWidth="1.2" fill="none" strokeLinecap="round">
        <path d="M16 7v16.5" />
        <path d="M11 12.5c1.6 0 2.6 1 2.6 2.6M21 12.5c-1.6 0-2.6 1-2.6 2.6M10.4 20c1.2-.6 2.6-.4 3.5.7M21.6 20c-1.2-.6-2.6-.4-3.5.7" />
      </g>
    ),
  },
  connectors: {
    color: '#22c3b5',
    body: (
      <>
        <rect x="11" y="3.5" width="2.8" height="8" rx="1.3" />
        <rect x="18.2" y="3.5" width="2.8" height="8" rx="1.3" />
        <rect x="8" y="10" width="16" height="11" rx="4" />
        <path d="M12.8 20h6.4v2.6a3.2 3.2 0 0 1-6.4 0z" />
        <rect x="15" y="24" width="2" height="4.5" rx="1" />
      </>
    ),
    detail: <circle cx="16" cy="15.5" r="1.7" fill={W} />,
  },
  models: {
    color: '#3ccf91',
    body: (
      <>
        <rect x="8" y="8" width="16" height="16" rx="3.5" />
        {[0, 1, 2].map((i) => (
          <g key={i}>
            <rect x="4.5" y={11 + i * 4} width="4.5" height="2" rx="1" />
            <rect x="23" y={11 + i * 4} width="4.5" height="2" rx="1" />
            <rect x={11 + i * 4} y="4.5" width="2" height="4.5" rx="1" />
            <rect x={11 + i * 4} y="23" width="2" height="4.5" rx="1" />
          </g>
        ))}
      </>
    ),
    detail: (
      <>
        <rect x="12" y="12" width="8" height="8" rx="2" fill="rgba(0,40,20,0.3)" />
        <rect x="13.6" y="13.6" width="4.8" height="4.8" rx="1.2" fill="rgba(255,255,255,0.45)" />
      </>
    ),
  },
  settings: { color: '#8b93a5', body: <path fillRule="evenodd" d={GEAR} /> },
  think: {
    color: '#ffb547',
    body: (
      <>
        <path d="M16 3.5a8.6 8.6 0 0 1 5 15.6V21a2 2 0 0 1-2 2h-6a2 2 0 0 1-2-2v-1.9a8.6 8.6 0 0 1 5-15.6z" />
        <rect x="12.4" y="24" width="7.2" height="3.4" rx="1.7" />
      </>
    ),
    detail: <path d="M13.2 13.6l1.6 2.3 1.2-2.8 1.2 2.8 1.6-2.3" stroke={W} strokeWidth="1.4" fill="none" strokeLinecap="round" strokeLinejoin="round" />,
  },
  deepsearch: {
    color: '#4fb0ff',
    free: true,
    body: (
      <>
        <path fillRule="evenodd" d="M14 3.5a10 10 0 1 1 0 20 10 10 0 0 1 0-20zm0 4a6 6 0 1 0 0 12 6 6 0 0 0 0-12z" />
        <rect x="20.6" y="19" width="4.4" height="10" rx="2.2" transform="rotate(-45 22.8 24)" />
      </>
    ),
    detail: (
      <>
        <circle cx="14" cy="13.5" r="6" fill="rgba(170,215,255,0.16)" />
        <path d="M14 9.6l1 2.8 2.8 1-2.8 1-1 2.8-1-2.8-2.8-1 2.8-1z" fill={W} />
      </>
    ),
  },
  attach: { color: '#a9b1c2', stroke: true, body: <path d="M20.5 10.5l-8.2 8.2a2.4 2.4 0 0 0 3.4 3.4l9-9a4.6 4.6 0 0 0-6.5-6.5l-9.4 9.4a6.8 6.8 0 0 0 9.6 9.6l7.2-7.2" /> },
  default: {
    color: '#ffcf4a',
    body: <circle cx="16" cy="15" r="11" />,
    detail: (
      <g fill="#3a2a00">
        <ellipse cx="12.3" cy="12.6" rx="1.5" ry="2" />
        <ellipse cx="19.7" cy="12.6" rx="1.5" ry="2" />
        <path d="M11 17.4c1.4 2.2 3 3.2 5 3.2s3.6-1 5-3.2" stroke="#3a2a00" strokeWidth="1.7" fill="none" strokeLinecap="round" />
      </g>
    ),
  },
  fun: {
    color: '#ff5fae',
    body: (
      <>
        <path d="M16 4.5l9.5 21.5h-19z" />
        <circle cx="16" cy="4.6" r="2.7" />
      </>
    ),
    detail: (
      <g stroke="rgba(255,255,255,0.8)" strokeWidth="1.9" strokeLinecap="round">
        <path d="M10.4 17.6l10.6-4.6M8.6 22.3l14.6-6.2" />
      </g>
    ),
  },
  tutor: {
    color: '#6b7cff',
    free: true,
    body: (
      <>
        <path d="M16 6l13 6-13 6L3 12z" />
        <path d="M9 15.4v5.2c0 1.8 3.1 3.6 7 3.6s7-1.8 7-3.6v-5.2l-7 3.3z" />
      </>
    ),
    detail: (
      <>
        <path d="M26 12.8v6.4" stroke="#ffcf4a" strokeWidth="1.4" strokeLinecap="round" />
        <circle cx="26" cy="20.2" r="1.5" fill="#ffcf4a" />
      </>
    ),
  },
  concise: { color: '#ffb547', body: <path d="M18.5 3L7 18h7.5l-2 11L25 13.5h-7.6z" /> },
  custom: {
    color: '#c7a6ff',
    body: <path d="M21.6 4.6a2.6 2.6 0 0 1 3.7 0l2.1 2.1a2.6 2.6 0 0 1 0 3.7L12.6 25.2 6 26.5l1.3-6.6z" />,
    detail: (
      <>
        <path d="M7.3 19.9l4.8 4.8L6 26.5z" fill="#2a2140" opacity="0.5" />
        <path d="M19.2 7l5.8 5.8" stroke="rgba(0,0,0,0.25)" strokeWidth="1.4" />
      </>
    ),
  },
  files: {
    color: '#f2a93b',
    body: <path d="M4 9a3 3 0 0 1 3-3h5.5l2.5 2.6H25a3 3 0 0 1 3 3V23a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3z" />,
    detail: <path d="M4 12.6h24" stroke="rgba(255,255,255,0.4)" strokeWidth="1" />,
  },
  web: {
    color: '#4fb0ff',
    body: <circle cx="16" cy="15" r="11" />,
    detail: (
      <g stroke="rgba(255,255,255,0.55)" strokeWidth="1.1" fill="none">
        <ellipse cx="16" cy="15" rx="4.6" ry="11" />
        <path d="M5 15h22M6.8 9.6h18.4M6.8 20.4h18.4" />
      </g>
    ),
  },
  code: {
    color: '#8a6bff',
    body: <rect x="4" y="6" width="24" height="20" rx="5" />,
    detail: <path d="M12.5 12l-4 4 4 4M19.5 12l4 4-4 4M17.3 10.5l-2.6 11" stroke="#fff" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />,
  },
  notes: {
    color: '#ffd166',
    body: <path d="M8 4h11l6 6v15a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z" />,
    detail: (
      <>
        <path d="M19 4v4.5a1.5 1.5 0 0 0 1.5 1.5H25z" fill="rgba(255,255,255,0.5)" />
        <path d="M9.5 15h11M9.5 19h11M9.5 23h7" stroke="rgba(60,40,0,0.32)" strokeWidth="1.5" strokeLinecap="round" />
      </>
    ),
  },
  tasks: {
    color: '#3ccf91',
    body: <rect x="5" y="5" width="22" height="22" rx="6" />,
    detail: <path d="M10.5 16.5l3.6 3.6 7.6-8" stroke="#fff" strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />,
  },
  data: {
    color: '#22c3b5',
    body: <path d="M6 8c0-2.2 4.5-4 10-4s10 1.8 10 4v15c0 2.2-4.5 4-10 4S6 25.2 6 23z" />,
    detail: (
      <>
        <ellipse cx="16" cy="8" rx="10" ry="4" fill="rgba(255,255,255,0.3)" />
        <path d="M6 13.5c0 2.2 4.5 4 10 4s10-1.8 10-4M6 18.5c0 2.2 4.5 4 10 4s10-1.8 10-4" stroke="rgba(0,40,40,0.25)" strokeWidth="1.2" fill="none" />
      </>
    ),
  },
  home: {
    color: '#ff8a5c',
    body: <path d="M16 4.5l12 10.2V25a2.5 2.5 0 0 1-2.5 2.5h-19A2.5 2.5 0 0 1 4 25V14.7z" />,
    detail: <rect x="13" y="18" width="6" height="9.5" rx="1.5" fill="rgba(60,10,0,0.3)" />,
  },
  registry: {
    color: '#a9b1c2',
    body: <path d="M16 3.5l11 5.5v13L16 27.5 5 22V9z" />,
    detail: (
      <>
        <path d="M16 3.5L27 9l-11 5.5L5 9z" fill="rgba(255,255,255,0.25)" />
        <path d="M5 9l11 5.5L27 9M16 14.5v13" stroke="rgba(0,0,0,0.25)" strokeWidth="1.2" fill="none" strokeLinejoin="round" />
      </>
    ),
  },
  key: {
    color: '#ffcf4a',
    body: (
      <>
        <circle cx="10.5" cy="16" r="6.5" />
        <rect x="15" y="14.4" width="13" height="3.2" rx="1.6" />
        <rect x="22" y="16" width="2.6" height="5" rx="1" />
        <rect x="25.4" y="16" width="2.6" height="3.6" rx="1" />
      </>
    ),
    detail: <circle cx="9.6" cy="16" r="2.2" fill="rgba(60,40,0,0.38)" />,
  },
  orb: {
    color: '#e8c46a',
    free: true,
    body: <circle cx="16" cy="15" r="9.5" />,
    detail: <ellipse cx="16" cy="15" rx="13.5" ry="4" fill="none" stroke="rgba(255,231,170,0.85)" strokeWidth="1.4" transform="rotate(-18 16 15)" />,
  },
  gpu: {
    color: '#3ccf91',
    body: (
      <>
        <rect x="3" y="8" width="26" height="15" rx="3.5" />
        <rect x="3" y="22" width="9" height="3.5" rx="1" />
      </>
    ),
    detail: (
      <>
        <circle cx="11" cy="15.5" r="4.6" fill="rgba(0,30,15,0.38)" />
        <circle cx="21" cy="15.5" r="4.6" fill="rgba(0,30,15,0.38)" />
        <circle cx="11" cy="15.5" r="1.4" fill="rgba(255,255,255,0.6)" />
        <circle cx="21" cy="15.5" r="1.4" fill="rgba(255,255,255,0.6)" />
      </>
    ),
  },
  shield: {
    color: '#ff8000',
    body: <path d="M16 3.5l10 4v7.5c0 6.3-4.2 10.6-10 13-5.8-2.4-10-6.7-10-13V7.5z" />,
    detail: <path d="M11.5 15.5l3.2 3.2 6-6.4" stroke="#fff" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />,
  },
} satisfies Record<string, Def>;

export type IconName = keyof typeof ICONS;

/** A connector category's icon. */
export const categoryIcon = (c: string): IconName => (({ files: 'files', web: 'web', code: 'code', notes: 'notes', tasks: 'tasks', data: 'data', home: 'home' }) as Record<string, IconName>)[c] ?? 'registry';

export function Icon3D({ name, size = 22, color, className, title }: { name: IconName; size?: number; color?: string; className?: string; title?: string }) {
  const def: Def = ICONS[name];
  const c = color ?? def.color;
  const id = useId().replace(/:/g, '');
  const u = (k: string) => `url(#${k}${id})`;
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} className={className} role={title ? 'img' : undefined} aria-hidden={title ? undefined : true}>
      {title && <title>{title}</title>}
      <defs>
        <linearGradient id={`b${id}`} x1="6" y1="4" x2="26" y2="29" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor={shade(c, 0.38)} />
          <stop offset="0.55" stopColor={c} />
          <stop offset="1" stopColor={shade(c, -0.32)} />
        </linearGradient>
        <linearGradient id={`g${id}`} x1="0" y1="3" x2="0" y2="18" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#fff" stopOpacity="0.42" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`d${id}`} x1="0" y1="17" x2="0" y2="29" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#000" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.24" />
        </linearGradient>
        <radialGradient id={`s${id}`} cx="11" cy="8" r="6" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#fff" stopOpacity="0.8" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`f${id}`} cx="16" cy="29.2" r="10" gradientTransform="matrix(1 0 0 0.2 0 23.36)" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#000" stopOpacity="0.5" />
          <stop offset="1" stopColor="#000" stopOpacity="0" />
        </radialGradient>
        <clipPath id={`c${id}`}>{def.body}</clipPath>
      </defs>
      <ellipse cx="16" cy="29.2" rx="10" ry="2" fill={u('f')} />
      {def.stroke ? (
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          <g stroke={shade(c, -0.35)} strokeWidth="3.4" transform="translate(0 0.6)">
            {def.body}
          </g>
          <g stroke={u('b')} strokeWidth="3">
            {def.body}
          </g>
          <g stroke="rgba(255,255,255,0.55)" strokeWidth="0.9" transform="translate(-0.5 -0.6)">
            {def.body}
          </g>
        </g>
      ) : (
        <>
          <g fill={u('b')}>{def.body}</g>
          <g clipPath={u('c')}>
            <rect width="32" height="32" fill={u('g')} />
            <rect width="32" height="32" fill={u('d')} />
            <ellipse cx="11" cy="8" rx="6" ry="3.6" transform="rotate(-28 11 8)" fill={u('s')} />
            {!def.free && def.detail}
          </g>
          {def.free && def.detail}
        </>
      )}
    </svg>
  );
}

/* ---------- line glyphs for small chrome ---------- */

const GLYPHS = {
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6L6 18',
  copy: 'M9 9h10v10H9zM5 15V5h10',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  chevronDown: 'M6 9l6 6 6-6',
  chevronRight: 'M9 6l6 6-6 6',
  chevronLeft: 'M15 6l-6 6 6 6',
  send: 'M12 19V5M5.5 11.5L12 5l6.5 6.5',
  stop: 'M7 7h10v10H7z',
  menu: 'M4 7h16M4 12h16M4 17h16',
  more: 'M6 12h.01M12 12h.01M18 12h.01',
  trash: 'M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  retry: 'M20 12a8 8 0 1 1-2.4-5.7M20 4v5h-5',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  upload: 'M12 20V9M7 14l5-5 5 5M5 4h14',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  external: 'M14 5h5v5M19 5l-8 8M17 14v5H5V7h5',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
  sidebar: 'M4 5h16v14H4zM9 5v14',
  panel: 'M4 5h16v14H4zM15 5v14',
  chats: 'M5 6h14M5 12h14M5 18h9',
  pin: 'M9 4h6l-1 6 3 3H7l3-3zM12 13v7',
  columns: 'M4 5h16v14H4zM12 5v14',
  command: 'M9 6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3z',
  keyboard: 'M3 7h18v10H3zM7 11h.01M11 11h.01M15 11h.01M8 14h8',
  phone: 'M8 3h8v18H8zM11 18h2',
  dot: 'M12 12h.01',
  warning: 'M12 4l9 16H3zM12 10v4M12 17h.01',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM5 20a7 7 0 0 1 14 0',
  file: 'M7 3h7l5 5v13H7zM14 3v5h5',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01',
  power: 'M12 3v8M7.2 6.5a7 7 0 1 0 9.6 0',
  attach: 'M20 11.5l-7.8 7.8a4.6 4.6 0 0 1-6.5-6.5l8.2-8.2a3 3 0 0 1 4.3 4.3l-8.2 8.2a1.5 1.5 0 0 1-2.1-2.1l7.4-7.4',
  key: 'M10.5 12.5L20 3M16 7l3 3M14 9l2 2M8 19a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3.5 9h17M3.5 15h17M12 3c2.4 2.5 3.6 5.5 3.6 9s-1.2 6.5-3.6 9c-2.4-2.5-3.6-5.5-3.6-9S9.6 5.5 12 3z',
  // The rail's screens, drawn as outlines.
  agents: 'M5 8a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3zM10 10.5v3M14 10.5v3',
  memory: 'M12 4l8 4-8 4-8-4zM4 12l8 4 8-4M4 16l8 4 8-4',
  connectors: 'M9 3v4M15 3v4M7 7h10v4a5 5 0 0 1-10 0zM12 16v5',
  models: 'M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
} as const;
export type GlyphName = keyof typeof GLYPHS;

export function Glyph({ name, size = 16, strokeWidth = 1.6, ...rest }: { name: GlyphName; size?: number; strokeWidth?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={name === 'more' || name === 'dot' ? 3.2 : strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...rest}>
      <path d={GLYPHS[name]} />
    </svg>
  );
}
