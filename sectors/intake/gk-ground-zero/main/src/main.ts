// GK Labs GROUND ZERO — entry point: wires the simulator, its UI, the War Room,
// the top bar, keyboard/mouse input and the render loop.
import './fonts.css';
import './styles.css';
import citiesJson from './data/cities.json';
import { Simulator } from './app/sim';
import { SimUI, settings } from './ui/sim-ui';
import { openAbout, closeModal } from './ui/pickers';
import { WEAPONS, weaponById } from './data/weapons';
import type { CityDef } from './sim/city';
import type { WarRoom } from './war/war';

const cities = citiesJson as unknown as CityDef[];
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('gl');
const loading = $('loading');
const loadMsg = loading.querySelector('.msg') as HTMLElement;
const params = new URLSearchParams(location.search + location.hash.replace(/^#/, '&'));

function fatal(msg: string) {
  loading.classList.remove('hidden');
  loadMsg.innerHTML = msg;
  (loading.querySelector('.bar2') as HTMLElement | null)?.remove();
}

// WebGL2 is required (instanced attributes, half-float render targets, MSAA targets).
if (!document.createElement('canvas').getContext('webgl2')) {
  fatal('GROUND ZERO needs a browser with WebGL 2 and a capable GPU.<br>Try a recent Chrome, Edge, Firefox or Safari on a desktop or high-end device.');
  throw new Error('WebGL2 unavailable');
}

const sim = new Simulator(canvas, $<HTMLDivElement>('flash'), $('labels'));
const q0 = params.get('q');
if (q0 && ['ultra', 'high', 'medium', 'low'].includes(q0)) { sim.engine.setQuality(q0); ($<HTMLSelectElement>('quality')).value = q0; }
const ui = new SimUI(sim, cities);
sim.onStatus = (s) => {
  if (s) { loading.classList.remove('hidden'); loadMsg.textContent = s; }
  else loading.classList.add('hidden');
};

// ------------------------------------------------------------------ modes
let mode: 'sim' | 'war' = 'sim';
let war: WarRoom | null = null;
async function setMode(m: 'sim' | 'war') {
  if (m === mode && (m === 'sim' || war)) return;
  mode = m;
  try { history.replaceState(null, '', m === 'war' ? '#war' : location.pathname + location.search); } catch { /* sandboxed */ }
  document.querySelectorAll<HTMLButtonElement>('.modes button').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
  document.body.classList.toggle('war-mode', m === 'war');
  const E = sim.engine;
  if (m === 'war') {
    ui.closeProbe();
    sim.playing = false;
    sim.audio.setFire(0);
    E.controls.enabled = false;
    if (!war) {
      sim.onStatus?.('Loading War Room…');
      const { WarRoom } = await import('./war/war');
      war = new WarRoom(canvas, cities);
      war.onOpenCity = (c, y) => openStrike(c, y);
      await war.globe.ready;
      sim.onStatus?.(null);
      if (mode !== 'war') return;
    }
    war.globe.resize(canvas.clientWidth, canvas.clientHeight);
    E.overrideScene = war.globe.scene;
    E.overrideCamera = war.globe.camera;
    war.setActive(true);
  } else {
    war?.setActive(false);
    E.overrideScene = null; E.overrideCamera = null;
    E.controls.enabled = true;
  }
}
document.querySelectorAll<HTMLButtonElement>('.modes button').forEach((b) => b.onclick = () => setMode(b.dataset.mode as 'sim' | 'war'));

/** War Room → Simulator: replay a strike on one of the 83 detailed cities. */
async function openStrike(c: CityDef, yieldKt: number) {
  await setMode('sim');
  const w = WEAPONS.filter((x) => x.kind === 'nuclear').reduce((a, b) => Math.abs(Math.log(b.yieldKt / yieldKt)) < Math.abs(Math.log(a.yieldKt / yieldKt)) ? b : a);
  await sim.loadCity(c);
  sim.setWeapon(w);
  sim.burst = 'air';
  ui.refreshAll();
  await ui.detonate();
}

// ------------------------------------------------------------------ top bar
$<HTMLSelectElement>('quality').onchange = (e) => {
  const v = (e.target as HTMLSelectElement).value;
  sim.engine.setQuality(v);
  // object budgets (buildings, trees, particles) apply when the city is rebuilt
  if (sim.def && !sim.sol && mode === 'sim') sim.loadCity(sim.def).then(() => ui.refreshAll());
  else ui.pushTicker(`Quality: ${v}. Object counts update on the next city load.`, 0, 'info');
};
const unitsBtn = $('units');
unitsBtn.onclick = () => {
  settings.imperial = !settings.imperial;
  unitsBtn.textContent = settings.imperial ? 'mi' : 'km';
  ui.syncControls(); ui.renderRight();
};
const soundBtn = $('sound');
soundBtn.onclick = () => {
  sim.audio.enabled = !sim.audio.enabled;
  soundBtn.classList.toggle('on', sim.audio.enabled);
  soundBtn.textContent = sim.audio.enabled ? '♪ Sound' : '♪ Muted';
  if (!sim.audio.enabled) sim.audio.setFire(0); else sim.audio.ensure();
};
$('about').onclick = () => openAbout();

// ------------------------------------------------------------------ canvas input
let down: { x: number; y: number; t: number; b: number } | null = null;
canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now(), b: e.button }; sim.engine.cancelFly(); sim.autoCam = false; sim.audio.ensure(); });
canvas.addEventListener('wheel', () => { sim.autoCam = false; sim.engine.cancelFly(); }, { passive: true });
canvas.addEventListener('pointerup', (e) => {
  const d = down; down = null;
  if (!d || mode !== 'sim' || d.b !== 0) return;
  if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5 || performance.now() - d.t > 450) return;
  const r = canvas.getBoundingClientRect();
  const nx = ((e.clientX - r.left) / r.width) * 2 - 1, ny = -((e.clientY - r.top) / r.height) * 2 + 1;
  const p = sim.engine.pickGround(nx, ny);
  if (!p || !sim.city) return;
  if (Math.hypot(p.x, p.z) > 380000) return;
  if (!sim.sol) { sim.setGZ(p.x, p.z); ui.syncControls(); ui.renderRight(); }
  else ui.openProbe(p.x, p.z);
});
canvas.addEventListener('dblclick', (e) => {
  if (mode !== 'sim') return;
  const r = canvas.getBoundingClientRect();
  const p = sim.engine.pickGround(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  if (p) { const d = sim.engine.camera.position.distanceTo(sim.engine.controls.target); sim.engine.flyTo(p, Math.max(60, d * 0.45), 60, undefined, 0.9); }
});

window.addEventListener('hashchange', () => setMode(location.hash === '#war' ? 'war' : 'sim'));

// ------------------------------------------------------------------ keyboard
window.addEventListener('keydown', (e) => {
  const tgt = e.target as HTMLElement;
  if (tgt && (tgt.tagName === 'INPUT' && (tgt as HTMLInputElement).type !== 'range' && (tgt as HTMLInputElement).type !== 'checkbox' || tgt.tagName === 'TEXTAREA' || tgt.tagName === 'SELECT')) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'Escape') { closeModal(); ui.closeProbe(); return; }
  if (!$('modal').classList.contains('hidden') || mode !== 'sim') return;
  const k = e.key.toLowerCase();
  if (k === ' ') { e.preventDefault(); ui.togglePlay(); }
  else if (k === 'd') ui.detonate();
  else if (k === 'r') { sim.reset(); ui.refreshAll(); }
  else if (k >= '0' && k <= '6') sim.cameraPreset(['auto', 'overview', 'skyline', 'street', 'top', 'orbit', 'regional'][+k]);
  else if (k === 'g') { sim.ground.ringsVisible = !sim.ground.ringsVisible; ui.renderRight(); }
  else if (k === 'f') { sim.ground.falloutVisible = !sim.ground.falloutVisible; ui.renderRight(); }
  else if (k === 'l') $('labels').classList.toggle('hidden');
  else if (k === 'p') perf.classList.toggle('hidden');
  else if (k === 'arrowright' && sim.sol) { sim.setTime(Math.max(0.01, sim.t) * 1.5); }
  else if (k === 'arrowleft' && sim.sol) { sim.setTime(Math.max(0.01, sim.t) / 1.5); }
});

// ------------------------------------------------------------------ perf HUD (P)
const perf = document.createElement('div');
perf.id = 'perf'; perf.className = 'hidden';
document.getElementById('app')!.appendChild(perf);
let fpsAcc = 0, fpsN = 0, fpsT = performance.now();

window.addEventListener('resize', () => { if (war) war.globe.resize(canvas.clientWidth, canvas.clientHeight); });

// ------------------------------------------------------------------ render loop
let last = performance.now();
function loop(now: number) {
  const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
  last = now;
  try {
    if (mode === 'war' && war) war.update(dt);
    else { sim.tick(dt); ui.frame(); }
    sim.engine.frame(dt);
  } catch (err) {
    console.error(err);
  }
  fpsAcc += dt; fpsN++;
  if (now - fpsT > 500) {
    const info = sim.engine.renderer.info;
    perf.textContent = `${(fpsN / fpsAcc).toFixed(0)} fps · ${info.render.calls} draws · ${(info.render.triangles / 1e6).toFixed(2)} M tris`;
    fpsAcc = 0; fpsN = 0; fpsT = now;
  }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// ------------------------------------------------------------------ boot
(async () => {
  const cityId = params.get('city') || 'nyc';
  const def = cities.find((c) => c.id === cityId) || cities.find((c) => c.id === 'nyc')!;
  const w = (params.get('weapon') && weaponById(params.get('weapon')!)) || WEAPONS.find((x) => x.name.startsWith('W88')) || WEAPONS[0];
  sim.setWeapon(w);
  await sim.loadCity(def);
  ui.refreshAll();
  if (params.get('mode') === 'war' || location.hash === '#war') setMode('war');
  else if (params.has('detonate')) ui.detonate();
})().catch((err) => { console.error(err); fatal('Failed to start: ' + String(err?.message || err)); });

// expose for debugging / automation
(window as any).GK = { sim, ui, weapons: WEAPONS, get war() { return war; }, setMode, openStrike };
