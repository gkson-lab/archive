// Modal pickers: weapon database browser, city browser, and the About / controls sheet.
import { WEAPONS, CATEGORIES, type Weapon } from '../data/weapons';
import type { CityDef } from '../sim/city';
import { fmtYield } from '../physics/effects';
import { esc } from '../core/util';

const modal = () => document.getElementById('modal')!;
export function closeModal() { const m = modal(); m.classList.add('hidden'); m.innerHTML = ''; }

function shell(title: string, aux = ''): { box: HTMLElement; head: HTMLElement; list: HTMLElement } {
  const m = modal();
  m.classList.remove('hidden');
  m.innerHTML = `<div class="modal-box"><div class="modal-head"><div class="title"><h2>${title}</h2><div style="display:flex;gap:10px;align-items:center"><span class="h-aux" style="color:var(--dim2);font-size:12px">${aux}</span><button class="x-btn" id="mclose">×</button></div></div></div><div class="modal-list"></div></div>`;
  m.onclick = (e) => { if (e.target === m) closeModal(); };
  (m.querySelector('#mclose') as HTMLElement).onclick = closeModal;
  return { box: m.querySelector('.modal-box') as HTMLElement, head: m.querySelector('.modal-head') as HTMLElement, list: m.querySelector('.modal-list') as HTMLElement };
}

export function openWeaponPicker(current: string, onPick: (w: Weapon) => void) {
  const { head, list } = shell('Weapons & events', `${WEAPONS.length} entries`);
  head.insertAdjacentHTML('beforeend', `<input class="search" id="wsearch" placeholder="Search — e.g. W88, Tsar, MOAB, Hiroshima, asteroid, Beirut…" autocomplete="off" />
    <div class="cats" id="wcats"><button data-c="" class="on">All</button>${CATEGORIES.map((c) => `<button data-c="${esc(c)}">${esc(c)}</button>`).join('')}</div>`);
  let cat = '';
  const input = head.querySelector('#wsearch') as HTMLInputElement;
  const lmin = -6, lmax = 8;
  const render = () => {
    const q = input.value.trim().toLowerCase();
    const items = WEAPONS.filter((w) => (!cat || w.cat === cat) && (!q || (w.name + ' ' + w.country + ' ' + w.cat + ' ' + (w.note || '')).toLowerCase().includes(q)));
    let html = '', last = '';
    for (const w of items) {
      if (w.cat !== last && !q) { html += `<div class="cat-h">${esc(w.cat)}</div>`; last = w.cat; }
      const pct = ((Math.log10(w.yieldKt) - lmin) / (lmax - lmin)) * 100;
      html += `<div class="wrow ${w.id === current ? 'sel' : ''}" data-id="${w.id}"><div><div class="wn">${esc(w.name)}</div><div class="wm">${esc(w.country)}${w.year ? ' · ' + w.year : ''} · ${w.kind}${w.note ? ' — ' + esc(w.note.slice(0, 90)) + (w.note.length > 90 ? '…' : '') : ''}</div></div>
        <div class="yb"><i style="width:${Math.max(2, pct).toFixed(1)}%"></i></div><div class="yv">${fmtYield(w.yieldKt)}</div></div>`;
    }
    list.innerHTML = html || '<div class="empty" style="padding:20px">No matches.</div>';
  };
  input.oninput = render;
  head.querySelectorAll<HTMLButtonElement>('#wcats button').forEach((b) => b.onclick = () => {
    cat = b.dataset.c || '';
    head.querySelectorAll('#wcats button').forEach((x) => x.classList.toggle('on', x === b));
    render();
  });
  list.onclick = (e) => {
    const row = (e.target as HTMLElement).closest('.wrow') as HTMLElement | null;
    if (!row) return;
    const w = WEAPONS.find((x) => x.id === row.dataset.id);
    if (w) { onPick(w); closeModal(); }
  };
  render();
  setTimeout(() => input.focus(), 30);
  const sel = list.querySelector('.sel'); if (sel) sel.scrollIntoView({ block: 'center' });
}

export function openCityPicker(cities: CityDef[], current: string, onPick: (c: CityDef) => void) {
  const { head, list } = shell('Choose a city', `${cities.length} cities · real coastlines, rivers & roads`);
  const regions = [...new Set(cities.map((c) => c.region))];
  head.insertAdjacentHTML('beforeend', `<input class="search" id="csearch" placeholder="Search cities or countries…" autocomplete="off" />
    <div class="cats" id="ccats"><button data-c="" class="on">All</button>${regions.map((c) => `<button data-c="${esc(c)}">${esc(c)}</button>`).join('')}</div>`);
  let reg = '';
  const input = head.querySelector('#csearch') as HTMLInputElement;
  const render = () => {
    const q = input.value.trim().toLowerCase();
    const items = cities.filter((c) => (!reg || c.region === reg) && (!q || (c.name + ' ' + c.country).toLowerCase().includes(q)));
    list.innerHTML = `<div class="city-grid">${items.map((c) => `<div class="city-card" data-id="${c.id}" style="${c.id === current ? 'border-color:rgba(255,106,42,.6)' : ''}"><div class="cn">${esc(c.name)}</div><div class="cc"><span>${esc(c.country)}</span><span>${c.pop >= 1 ? c.pop.toFixed(1) + ' M' : Math.round(c.pop * 1000) + 'k'}</span></div></div>`).join('')}</div>`;
  };
  input.oninput = render;
  head.querySelectorAll<HTMLButtonElement>('#ccats button').forEach((b) => b.onclick = () => {
    reg = b.dataset.c || '';
    head.querySelectorAll('#ccats button').forEach((x) => x.classList.toggle('on', x === b));
    render();
  });
  list.onclick = (e) => {
    const card = (e.target as HTMLElement).closest('.city-card') as HTMLElement | null;
    if (!card) return;
    const c = cities.find((x) => x.id === card.dataset.id);
    if (c) { closeModal(); onPick(c); }
  };
  render();
  setTimeout(() => input.focus(), 30);
}

export function openAbout() {
  const { list } = shell('About GROUND ZERO', 'GK Labs');
  list.classList.add('about');
  list.innerHTML = `
    <p><b>GROUND ZERO</b> is a GK Labs physics simulator that runs entirely on your device. It models what nuclear and conventional explosions do to real cities — from the first millisecond of the fireball to the forest that grows over the ruins ten thousand years later.</p>
    <h4>Physics</h4>
    <p>Blast uses Kinney–Graham free-air overpressure scaled to TNT equivalence with ground reflection, Mach-stem enhancement and height-of-burst curves; shock arrival times are integrated from the Rankine–Hugoniot shock velocity. Thermal fluence follows a point-source model with atmospheric transmittance set by visibility. Prompt radiation uses exponential attenuation with yield-dependent relaxation length. Fallout is an eight-particle-class Gaussian plume with Way–Wigner t<sup>−1.2</sup> decay and a Cs-137 tail. Mushroom-cloud height, cap radius and rise time scale with yield.</p>
    <p>Every building has its own structural type and strength. Shock arrival triggers one of five fates — pancake collapse under gravity, toppling as an inverted pendulum, disintegration in the blast wind, partial collapse, or vaporisation in the fireball. Hundreds of thousands of debris fragments fly on exact linear-drag ballistic trajectories and slide to rest. Fires ignite from the thermal pulse and blast damage, then spread block by block via a minimum-travel-time solver that accounts for fuel load, rivers, wind and firestorm conditions. Casualties combine blast, burns, radiation, fire and fallout over a day/night population model.</p>
    <h4>Controls</h4>
    <p><kbd>Drag</kbd> orbit · <kbd>Right-drag</kbd> pan · <kbd>Scroll</kbd> zoom to cursor · <kbd>Click</kbd> set ground zero (before) / probe a location (after)<br>
    <kbd>Space</kbd> play/pause · <kbd>D</kbd> detonate · <kbd>R</kbd> reset · <kbd>1</kbd>–<kbd>6</kbd> camera presets · <kbd>G</kbd> effect rings · <kbd>F</kbd> fallout overlay · <kbd>L</kbd> labels</p>
    <h4>War Room</h4>
    <p>Pick a nation, assign targets and defend against incoming strikes on the global stage. Interceptors, early-warning false alarms, escalation and the climatic aftermath (soot, cooling, famine) are modelled from published studies. Click any struck city to examine it in the 3D simulator.</p>
    <h4>Data</h4>
    <p>Geography: Natural Earth (public domain). Weapon yields: open-source estimates (FAS, Bulletin of the Atomic Scientists, DOE test records). Effects calibrated against Glasstone &amp; Dolan, <i>The Effects of Nuclear Weapons</i> (1977) and OTA, <i>The Effects of Nuclear War</i> (1979). City buildings are procedurally generated from real urban extents and landmark positions.</p>
    <h4>Purpose</h4>
    <p>This is an educational tool built to convey the scale of these weapons. All figures are estimates with large uncertainties.</p>
    <p style="color:var(--dim2);margin-top:20px">© GK Labs · GROUND ZERO</p>`;
}
