// Small pieces of motion used across the page: cursor, magnetic buttons, marquees, split headlines,
// the word-by-word statement, the nav that hides on the way down, and a toast.
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { SplitText } from 'gsap/SplitText';

export const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;
export const $$ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => [...root.querySelectorAll(sel)] as T[];

let pointer: { x: number; y: number } | null = null;
let setCursorFor: (t: Element | null) => void = () => {};

export function cursor() {
  const el = $('.cursor');
  const label = $('.cursor-label', el);
  if (!matchMedia('(hover: hover)').matches) return;
  const x = gsap.quickTo(el, 'x', { duration: 0.35, ease: 'power3' });
  const y = gsap.quickTo(el, 'y', { duration: 0.35, ease: 'power3' });
  setCursorFor = (t) => {
    const withLabel = t?.closest<HTMLElement>('[data-cursor]');
    const link = t?.closest('a, button, summary, select, input, [role="link"]');
    el.classList.toggle('is-label', !!withLabel);
    el.classList.toggle('is-link', !withLabel && !!link);
    if (withLabel) label.textContent = withLabel.dataset.cursor ?? '';
  };
  addEventListener('pointermove', (e) => {
    el.classList.add('is-on');
    pointer = { x: e.clientX, y: e.clientY };
    x(e.clientX);
    y(e.clientY);
    setCursorFor(e.target as Element);
  });
  document.addEventListener('pointerleave', () => el.classList.remove('is-on'));
}

/** After the page under a still pointer changes (a view swap), match the cursor to what is under it now. */
export function refreshCursor() {
  setCursorFor(pointer ? document.elementFromPoint(pointer.x, pointer.y) : null);
}

export function magnetic(root: ParentNode = document) {
  if (!matchMedia('(hover: hover)').matches) return;
  for (const el of $$('[data-magnetic]', root)) {
    if (el.dataset.magnetized) continue;
    el.dataset.magnetized = '1';
    const inner = el.querySelector('span');
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2);
      const dy = e.clientY - (r.top + r.height / 2);
      gsap.to(el, { x: dx * 0.28, y: dy * 0.38, duration: 0.5, ease: 'power3' });
      if (inner) gsap.to(inner, { x: dx * 0.12, y: dy * 0.16, duration: 0.5, ease: 'power3' });
    });
    el.addEventListener('pointerleave', () => {
      gsap.to(el, { x: 0, y: 0, duration: 0.9, ease: 'elastic.out(1, 0.4)' });
      if (inner) gsap.to(inner, { x: 0, y: 0, duration: 0.9, ease: 'elastic.out(1, 0.4)' });
    });
  }
}

/** Endless text rows. They speed up with the scroll and lean into its direction. */
export function marquees(getVelocity: () => number, reduced: boolean) {
  const tracks = $$('[data-marquee]').map((track) => {
    // Repeat the content until it is at least twice the screen wide, so the loop never shows a gap.
    const original = track.innerHTML;
    if (original.trim()) {
      let guard = 0;
      while (track.scrollWidth < innerWidth * 2.2 && guard++ < 12) track.insertAdjacentHTML('beforeend', original);
      track.insertAdjacentHTML('beforeend', track.innerHTML);
    }
    const rev = !!track.closest('.marquee-rev');
    return { track, x: 0, rev };
  });
  if (reduced) return;
  gsap.ticker.add((_t, dms) => {
    const dt = dms / 1000;
    const v = getVelocity();
    for (const m of tracks) {
      const half = m.track.scrollWidth / 2;
      if (!half) continue;
      const speed = (60 + Math.min(900, Math.abs(v) * 40)) * (m.rev ? -1 : 1) * (v < -0.5 ? -1 : 1);
      m.x -= speed * dt;
      if (m.x <= -half) m.x += half;
      if (m.x > 0) m.x -= half;
      m.track.style.transform = `translate3d(${m.x}px,0,0)`;
    }
  });
}

/** Headlines rise out of a mask, word by word, when they scroll into view. */
export function splits(root: ParentNode = document, reduced = false) {
  for (const el of $$('[data-split]', root)) {
    if (el.dataset.splitDone) continue;
    el.dataset.splitDone = '1';
    if (reduced) continue;
    const split = SplitText.create(el, { type: 'lines,words', mask: 'lines', linesClass: 'split-line' });
    gsap.from(split.words, {
      yPercent: 110,
      rotate: 4,
      duration: 1.1,
      ease: 'expo.out',
      stagger: 0.05,
      scrollTrigger: { trigger: el, start: 'top 86%', once: true },
    });
  }
}

/** The statement lights up one word at a time as you scroll through it. */
export function scrubWords(reduced: boolean) {
  for (const el of $$('[data-scrub-words]')) {
    const words = el.textContent!.trim().split(/\s+/);
    el.innerHTML = words.map((w) => `<span class="w">${w}</span>`).join(' ');
    if (reduced) continue;
    gsap.to($$('.w', el), {
      opacity: 1,
      stagger: 0.1,
      ease: 'none',
      scrollTrigger: { trigger: el, start: 'top 78%', end: 'bottom 52%', scrub: 0.4 },
    });
  }
}

export function nav(reduced: boolean) {
  const bar = $('.nav');
  const btn = $<HTMLButtonElement>('.nav-menu');
  const menu = $('.menu');
  let last = scrollY;
  addEventListener(
    'scroll',
    () => {
      const y = scrollY;
      if (!menu.hidden) return;
      bar.classList.toggle('is-hidden', !reduced && y > last + 4 && y > 200);
      if (y < last - 4) bar.classList.remove('is-hidden');
      last = y;
    },
    { passive: true },
  );
  // Dark text over the light sections.
  const paperCheck = () => {
    const y = 36;
    const over = $$('.paper').some((p) => {
      const r = p.getBoundingClientRect();
      return r.top <= y && r.bottom >= y && p.offsetParent !== null;
    });
    bar.classList.toggle('on-paper', over);
  };
  addEventListener('scroll', paperCheck, { passive: true });
  ScrollTrigger.addEventListener('refresh', paperCheck);

  const setOpen = (open: boolean) => {
    btn.setAttribute('aria-expanded', String(open));
    if (open) {
      menu.hidden = false;
      bar.classList.remove('is-hidden', 'on-paper');
      if (!reduced) gsap.from($$('a', menu), { yPercent: 60, opacity: 0, stagger: 0.05, duration: 0.7, ease: 'expo.out' });
    } else {
      menu.hidden = true;
      paperCheck();
    }
  };
  btn.addEventListener('click', () => setOpen(!!menu.hidden));
  menu.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('a')) setOpen(false);
  });
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !menu.hidden) setOpen(false);
  });
}

let toastTimer = 0;
export function toast(text: string) {
  const el = $('.toast');
  el.textContent = text;
  el.hidden = false;
  gsap.fromTo(el, { y: 30, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5, ease: 'back.out(2)' });
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => gsap.to(el, { y: 30, opacity: 0, duration: 0.3, onComplete: () => void (el.hidden = true) }), 3600);
}

export const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
