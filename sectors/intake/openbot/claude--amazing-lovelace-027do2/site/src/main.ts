import './sentry';
import './styles.css';
import './play.css';
import './blueprint.css';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { SplitText } from 'gsap/SplitText';
import Lenis from 'lenis';
import { Stage } from './stage';
import { byId, MASCOT, SECRET, type Agent } from './agents';
import { $, $$, cursor, magnetic, marquees, nav, refreshCursor, scrubWords, splits, toast } from './ui';
import { builder, connectors, gpuFit, hall, memory, personas, think } from './sections';
import { renderAgent } from './agentView';
import { keyboard, phone, playground, sitePalette, switchboard } from './play';
import { blueprint } from './blueprint';

document.documentElement.classList.remove('no-js');
gsap.registerPlugin(ScrollTrigger, SplitText);
history.scrollRestoration = 'manual';
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- smooth scroll + one clock for everything ----------
const lenis = reduced ? null : new Lenis({ lerp: 0.09, autoRaf: false });
lenis?.on('scroll', ScrollTrigger.update);
const scrollToY = (y: number, immediate = false) => {
  if (lenis) lenis.scrollTo(y, { immediate, duration: 1.4, force: true });
  else scrollTo({ top: y, behavior: immediate || reduced ? 'instant' : 'smooth' });
};
const scrollToEl = (el: Element | null, immediate = false) => {
  if (!el) return;
  scrollToY(el.getBoundingClientRect().top + scrollY, immediate);
};

const stage = new Stage($<HTMLCanvasElement>('.stage'), reduced);
let last = performance.now();
gsap.ticker.add((time) => {
  lenis?.raf(time * 1000);
  const now = performance.now();
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  stage.render(dt, now / 1000);
});
gsap.ticker.lagSmoothing(0);

// ---------- the secret (↑ ↑ ↓ ↓ ← → ← → B A) ----------
const SECRET_KEY = 'openbot-prototype';
let secret = localStorage.getItem(SECRET_KEY) === '1';

// ---------- sections ----------
stage.scan();
cursor();
magnetic();
nav(reduced);
splits(document, reduced);
scrubWords(reduced);
marquees(() => lenis?.velocity ?? 0, reduced);
const hallApi = hall(stage, (id) => (location.hash = `#/agent/${id}`), reduced, () => secret, scrollToY);
const build = builder(stage, reduced);
memory(stage, reduced);
think(reduced);
personas(stage, reduced);
gpuFit();
connectors();
const play = playground(stage, reduced);
switchboard(reduced);
phone(reduced);
keyboard(reduced);
stage.scan();
const goTo = (sel: string) => {
  if (view === 'agent') {
    history.pushState(null, '', sel);
    void transition(() => showHome(sel));
  } else scrollToEl(document.querySelector(sel));
};
const palette = sitePalette(goTo, [
  { label: 'Ask the playground about Rust', hint: 'Try it', run: () => (goTo('#try'), setTimeout(() => play.ask('Should I learn Rust?'), 900)) },
  { label: 'Shuffle a new agent', hint: 'Build one', run: () => (goTo('#build'), setTimeout(() => $<HTMLButtonElement>('[data-shuffle]').click(), 900)) },
  { label: 'Run Coder’s task', hint: 'Permissions', run: () => (goTo('#permissions'), setTimeout(() => $<HTMLButtonElement>('[data-board-run]').click(), 900)) },
  { label: 'Download openbot', hint: 'Get it', run: () => goTo('#download') },
  { label: 'Open the GitHub repository', hint: 'Source', run: () => void open('https://github.com/gkson-lab/openbot', '_blank', 'noopener') },
]);
$('[data-palette]').addEventListener('click', () => palette.open());
blueprint({ reduced, pause: () => lenis?.stop(), resume: () => lenis?.start() });

// ---------- hero ----------
const heroBot = $('.hero-bot');
heroBot.addEventListener('click', () => stage.hello(heroBot, 'wave'));
if (!reduced) {
  const st = { trigger: '.hero', start: 'top top', end: 'bottom top', scrub: true };
  gsap.to('.hero-word span', { xPercent: (i: number) => (i - 3) * 38, yPercent: (i: number) => -Math.abs(i - 3) * 8, ease: 'none', scrollTrigger: st });
  // Swap the CSS centring for GSAP's own, so the scroll tween starts from a known place.
  gsap.set(heroBot, { x: 0, y: 0, xPercent: -50, yPercent: -50 });
  gsap.to(heroBot, { scale: 0.72, yPercent: -30, ease: 'none', scrollTrigger: st });
  gsap.to('.hero-foot', { opacity: 0, y: -40, ease: 'none', scrollTrigger: { ...st, end: '40% top' } });
}

// ---------- views: home and an agent's page, swapped behind a wipe ----------
const home = $('#main');
const agentView = $('#agent-view');
const wipe = $('.wipe');
let view: 'home' | 'agent' = 'home';

function transition(swap: () => void): Promise<void> {
  return new Promise((done) => {
    if (reduced) {
      swap();
      return done();
    }
    lenis?.stop();
    gsap
      .timeline({ onComplete: () => (lenis?.start(), done()) })
      // y: 0 clears the pixel offset GSAP reads from the CSS translateY(100%), so only yPercent moves it.
      .set(wipe, { y: 0, yPercent: 100 })
      .to(wipe, { yPercent: 0, duration: 0.7, ease: 'expo.inOut' })
      .from('.wipe-word', { yPercent: 60, opacity: 0, duration: 0.5, ease: 'expo.out' }, '-=0.25')
      .add(swap)
      .to(wipe, { yPercent: -100, duration: 0.8, ease: 'expo.inOut' }, '+=0.12');
  });
}

// While an agent's page is open the home page is display:none. GSAP can't read transforms there, so it
// briefly lifts each element out of the DOM to measure it, which reorders the spaces between split words.
// So the home page's scroll animations are parked (reverted while still laid out) and woken on the way back.
let parked: ScrollTrigger[] = [];
let agentTriggers: ScrollTrigger[] = [];

function showAgent(a: Agent) {
  if (view === 'home') {
    parked = ScrollTrigger.getAll();
    parked.forEach((t) => t.disable());
  }
  agentTriggers.forEach((t) => t.kill());
  home.hidden = true;
  agentView.hidden = false;
  agentView.innerHTML = renderAgent(a, secret);
  stage.scan();
  const before = new Set(ScrollTrigger.getAll());
  splits(agentView, reduced);
  agentTriggers = ScrollTrigger.getAll().filter((t) => !before.has(t));
  magnetic(agentView);
  ScrollTrigger.refresh();
  lenis?.resize(); // the page height just changed; without this Lenis clamps to the old height
  scrollToY(0, true);
  refreshCursor();
  view = 'agent';
  document.title = `${a.name} · openbot`;
}

function showHome(target: string | null) {
  agentTriggers.forEach((t) => t.kill());
  agentTriggers = [];
  agentView.hidden = true;
  agentView.innerHTML = '';
  home.hidden = false;
  parked.forEach((t) => t.enable(false, false));
  parked = [];
  stage.scan();
  ScrollTrigger.refresh();
  lenis?.resize();
  scrollToEl(target ? document.querySelector(target) : null, true);
  refreshCursor();
  view = 'home';
  document.title = 'openbot: the open-source AI that lives on your PC';
}

async function route() {
  const m = location.hash.match(/^#\/agent\/([\w-]+)/);
  if (m) {
    const a = byId(m[1]!);
    if (!a || a.kind === 'mascot' || (a.kind === 'secret' && !secret)) {
      history.replaceState(null, '', '#agents');
      return route();
    }
    await transition(() => showAgent(a));
    const bot = $('.av-bot', agentView);
    if (bot) setTimeout(() => stage.hello(bot, 'wave'), 250);
  } else if (view === 'agent') {
    await transition(() => showHome(location.hash || '#agents'));
  }
}
addEventListener('hashchange', route);

// In-page links scroll smoothly; from an agent's page they go home first.
document.addEventListener('click', async (e) => {
  const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[data-link], a[data-home]');
  const like = (e.target as HTMLElement).closest<HTMLElement>('[data-build-like]');
  if (like) {
    const agent = byId(like.dataset.buildLike!);
    history.pushState(null, '', '#build');
    await transition(() => showHome('#build'));
    if (agent) build.load(agent);
    return;
  }
  if (!a) return;
  const href = a.getAttribute('href') ?? '';
  if (!href.startsWith('#') || href.startsWith('#/')) return;
  e.preventDefault();
  if (view === 'agent') {
    history.pushState(null, '', href);
    await transition(() => showHome(href));
  } else {
    scrollToEl(href === '#top' ? document.body : document.querySelector(href));
  }
});

// ---------- konami ----------
const CODE = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a'];
let pos = 0;
addEventListener('keydown', (e) => {
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  pos = k === CODE[pos] ? pos + 1 : k === CODE[0] ? 1 : 0;
  if (pos < CODE.length) return;
  pos = 0;
  if (!secret) {
    secret = true;
    localStorage.setItem(SECRET_KEY, '1');
    hallApi.render();
    ScrollTrigger.refresh();
  }
  toast('Prototype unlocked: No. 000 joined the hall of fame.');
  stage.setLook(heroBot, SECRET.look);
  stage.hello(heroBot, 'wink');
  setTimeout(() => stage.setLook(heroBot, MASCOT.look), 6000);
});

// ---------- loader, then the hero comes in and the bot waves ----------
async function intro() {
  const loader = $('.loader');
  const count = $('[data-count]');
  const fonts = document.fonts.ready;
  if (reduced) {
    loader.remove();
    await fonts;
    return;
  }
  document.body.classList.add('is-loading');
  lenis?.stop();
  const outline = $$<SVGRectElement>('.loader-mark rect:not(.lm-eye)');
  outline.forEach((r) => {
    const len = r.getTotalLength();
    r.style.strokeDasharray = `${len}`;
    r.style.strokeDashoffset = `${len}`;
  });
  const eyes = $$<SVGRectElement>('.lm-eye');
  const n = { v: 0 };
  const tl = gsap.timeline();
  tl.to(outline, { strokeDashoffset: 0, duration: 1.1, ease: 'power2.inOut', stagger: 0.15 }, 0)
    .to(n, { v: 100, duration: 1.6, ease: 'power2.inOut', onUpdate: () => void (count.textContent = String(Math.round(n.v))) }, 0)
    .from(eyes, { scaleY: 0, duration: 0.35, stagger: 0.08, ease: 'back.out(3)' }, 0.95)
    .to(eyes[0]!, { scaleY: 0.12, duration: 0.09, yoyo: true, repeat: 1, ease: 'power2.in' }, 1.5);
  await Promise.all([tl.then(), fonts]);
  ScrollTrigger.refresh();
  const out = gsap.timeline();
  out
    .to(loader, { yPercent: -100, duration: 1.05, ease: 'expo.inOut' })
    .from('.hero-word span', { yPercent: 110, duration: 1.3, ease: 'expo.out', stagger: 0.05 }, '-=0.5')
    .from('.hero-foot > *', { y: 30, opacity: 0, duration: 1, ease: 'expo.out', stagger: 0.08 }, '<0.25')
    .add(() => stage.hello(heroBot, 'wave'), '<0.15');
  await out.then();
  loader.remove();
  document.body.classList.remove('is-loading');
  lenis?.start();
}

intro().then(() => {
  ScrollTrigger.refresh();
  if (location.hash.startsWith('#/agent/')) route();
  else if (location.hash.length > 1) scrollToEl(document.querySelector(location.hash));
});
