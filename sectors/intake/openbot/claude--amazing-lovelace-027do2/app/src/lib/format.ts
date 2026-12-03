// Small formatting helpers shared by the screens.
import type { ModelList } from './types.ts';

export function cx(...a: (string | false | null | undefined | 0)[]): string {
  return a.filter(Boolean).join(' ');
}

/** The engine stores ISO times; older SQLite-style times ("2026-12-03 10:00:00") are UTC too. */
export function parseTime(s: string): Date {
  return new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s.replace(' ', 'T')}Z`);
}

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${Math.round(n / 1024)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(1)} GB`;
}

export function seconds(ms: number): string {
  const s = ms / 1000;
  if (s < 1) return `${s.toFixed(1)} s`;
  if (s < 10) return `${s.toFixed(1)} s`;
  if (s < 90) return `${Math.round(s)} s`;
  return `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
}

export function count(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

export function dayGroup(iso: string, now = new Date()): 'Today' | 'Yesterday' | 'Earlier' {
  const d = parseTime(iso);
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (d.getTime() >= start) return 'Today';
  if (d.getTime() >= start - 86400000) return 'Yesterday';
  return 'Earlier';
}

export function shortDate(iso: string): string {
  const d = parseTime(iso);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}

export function domain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

const FORMS: Record<string, [string, string]> = {
  Search: ['Searching', 'Searched'],
  Read: ['Reading', 'Read'],
  Run: ['Running', 'Ran'],
  Write: ['Writing', 'Wrote'],
  Edit: ['Editing', 'Edited'],
  List: ['Listing', 'Listed'],
  Remember: ['Remembering', 'Remembered'],
  Ask: ['Asking', 'Asked'],
  Use: ['Using', 'Used'],
};

/** "Search the web for x" becomes "Searching the web for x" while it runs and "Searched the web for x" after. */
export function tense(summary: string, status: 'running' | 'waiting' | 'ok' | 'fail' | 'denied'): string {
  const m = /^([A-Z][a-z]+)\b([\s\S]*)$/.exec(summary);
  const forms = m ? FORMS[m[1]!] : undefined;
  if (!m || !forms) return summary;
  if (status === 'running') return forms[0] + m[2];
  if (status === 'ok') return forms[1] + m[2];
  return summary;
}

/** A role's model ("qwen3:8b", "anthropic", "openai/gpt-5") as a full model ref. */
export function resolveRef(ref: string | null | undefined, list: ModelList | null): string | null {
  if (!ref) return null;
  if (ref.includes('/')) return ref;
  const first = list?.models.find((m) => m.provider === ref);
  if (first) return first.ref;
  return `ollama/${ref}`;
}

export function modelLabel(ref: string | null | undefined, list: ModelList | null): string {
  if (!ref) return 'Default model';
  const m = list?.models.find((x) => x.ref === ref);
  if (m) return m.label;
  const at = ref.indexOf('/');
  return at >= 0 ? ref.slice(at + 1) : ref;
}

/** Splits text on `code` spans so they can be shown in mono. */
export function codeSpans(text: string): { code: boolean; text: string }[] {
  return text.split(/(`[^`]+`)/g).filter(Boolean).map((p) => (p.startsWith('`') && p.endsWith('`') && p.length > 2 ? { code: true, text: p.slice(1, -1) } : { code: false, text: p }));
}

/** Turns [n] marks in an answer into links to its numbered sources, leaving code alone. */
export function linkCitations(text: string, max: number): string {
  if (!max) return text;
  const parts = text.split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/g);
  return parts.map((p, i) => (i % 2 ? p : p.replace(/\[(\d{1,2})\](?![(:])/g, (m, n: string) => (Number(n) >= 1 && Number(n) <= max ? `[${n}](#cite-${n})` : m)))).join('');
}

export function greeting(name: string | null | undefined, now = new Date()): string {
  const h = now.getHours();
  const part = h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  return name ? `${part}, ${name}` : part;
}

export const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'agent';
