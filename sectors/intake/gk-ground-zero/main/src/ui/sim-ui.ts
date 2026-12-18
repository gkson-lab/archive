// Simulator UI: target/weapon/burst/conditions panel, effects & casualty panel, timeline,
// milestone ticker and the location probe.
import { Simulator, SPEEDS, T_MAX, type BurstMode } from '../app/sim';
import { fmtDist, fmtArea, fmtYield, fmtNum, fmtTime, Effects } from '../physics/effects';
import { SPECIES, SHELTERS } from '../data/species';
import { fate, pointPhysics } from '../sim/fate';
import { el, esc, YEAR, clamp } from '../core/util';
import { openWeaponPicker, openCityPicker } from './pickers';
import type { CityDef } from '../sim/city';

export const settings = { imperial: false };
const KIND_LABEL: Record<string, string> = { nuclear: 'Nuclear', conventional: 'Conventional', thermobaric: 'Thermobaric', cosmic: 'Impact' };
const L0 = -2, L1 = Math.log10(T_MAX);
export const tToU = (t: number) => (t <= 0.01 ? 0 : clamp((Math.log10(t) - L0) / (L1 - L0), 0, 1));
export const uToT = (u: number) => Math.pow(10, L0 + u * (L1 - L0));
const D = (m: number) => fmtDist(m, settings.imperial);

export class SimUI {
  left = document.getElementById('left')!;
  right = document.getElementById('right')!;
  tl = document.getElementById('timeline')!;
  ticker = document.getElementById('ticker')!;
  probeEl = document.getElementById('probe')!;
  private probePt: { x: number; z: number } | null = null;
  private probeShelter = 'open';
  private probeAll = false;
  private lastProbe = 0;
  private els: Record<string, HTMLElement> = {};
  private scrubbing = false;
  cities: CityDef[];

  constructor(public sim: Simulator, cities: CityDef[]) {
    this.cities = cities;
    this.buildLeft();
    this.buildTimeline();
    this.renderRight();
    sim.onMilestone = (m) => this.pushTicker(m.text, m.t, m.kind);
    sim.onSolved = () => { this.renderRight(); this.renderMilestones(); this.updateWeaponCard(); };
  }

  // ------------------------------------------------------------------ left
  private buildLeft() {
    const s = this.sim;
    this.left.innerHTML = `
      <div class="sec"><h3>Target <span class="h-aux" id="gz-info"></span></h3>
        <div class="card" id="city-card"><div class="t1" id="city-name">—</div><div class="t2" id="city-sub"></div><div class="chev">›</div></div>
        <div class="hint">⌖ <span><b>Click the map</b> to move ground zero</span></div>
      </div>
      <div class="sec"><h3>Weapon <span class="h-aux" id="w-count"></span></h3>
        <div class="card" id="weapon-card"><div class="t1" id="w-name"></div><div class="t2" id="w-sub"></div><div class="chev">›</div></div>
        <div class="note" id="w-note"></div>
        <div class="row"><label>Yield</label><input type="range" id="yield" min="0" max="1000" step="1"><span class="val" id="yield-v"></span></div>
        <div class="seg" id="kind-seg">${['nuclear', 'conventional', 'thermobaric', 'cosmic'].map((k) => `<button data-k="${k}">${KIND_LABEL[k]}</button>`).join('')}</div>
      </div>
      <div class="sec"><h3>Burst <span class="h-aux" id="burst-h"></span></h3>
        <div class="seg" id="burst-seg"><button data-b="weapon">Default</button><button data-b="air">Optimal air</button><button data-b="surface">Surface</button><button data-b="custom">Custom</button></div>
        <div class="row" id="hob-row"><label>Height</label><input type="range" id="hob" min="0" max="1000" step="1"><span class="val" id="hob-v"></span></div>
        <div class="row" id="fis-row"><label>Fission</label><input type="range" id="fission" min="0" max="100" step="1"><span class="val" id="fission-v"></span></div>
      </div>
      <div class="sec"><h3>Conditions</h3>
        <div class="seg" id="tod-seg"><button data-n="0">☀ Day</button><button data-n="1">☾ Night</button></div>
        <div class="row"><label>Wind from</label><input type="range" id="wdir" min="0" max="359" step="1"><span class="val" id="wdir-v"></span></div>
        <div class="row"><label>Wind speed</label><input type="range" id="wspd" min="0" max="120" step="1"><span class="val" id="wspd-v"></span></div>
        <div class="row"><label>Visibility</label><input type="range" id="vis" min="1" max="80" step="1"><span class="val" id="vis-v"></span></div>
        <div class="row"><label>Humidity</label><input type="range" id="hum" min="0" max="100" step="1"><span class="val" id="hum-v"></span></div>
        <div class="row"><label>Sheltering</label><select id="shelter" class="chip-btn" style="flex:1">
          <option value="1.5">Unwarned (PF 1.5)</option><option value="3" selected>Typical indoors (PF 3)</option><option value="10">Warned, sheltering (PF 10)</option><option value="40">Fallout shelters (PF 40)</option></select></div>
        <div class="row"><label class="toggle"><input type="checkbox" id="snow"><span class="sw"></span>Snow cover</label></div>
      </div>
      <div class="sec">
        <button class="detonate" id="detonate"><span>DETONATE</span></button>
        <div class="reset-row"><button class="small-btn" id="reset">↺ Reset</button><button class="small-btn" id="random-gz">⤨ Random target</button></div>
      </div>`;
    const $ = (id: string) => this.left.querySelector('#' + id) as HTMLInputElement;
    $('city-card').onclick = () => openCityPicker(this.cities, s.def?.id ?? '', (c) => s.loadCity(c).then(() => this.refreshAll()));
    $('weapon-card').onclick = () => openWeaponPicker(s.weapon.id, (w) => { s.setWeapon(w); this.syncControls(); this.renderRight(); });
    const yieldEl = $('yield');
    yieldEl.oninput = () => {
      s.yieldKt = Math.pow(10, -6 + (+yieldEl.value / 1000) * 14);
      s.weapon = { ...s.weapon, id: 'custom', name: 'Custom device', yieldKt: s.yieldKt, note: 'User-defined yield.', country: '—', year: null, cat: 'Custom' };
      if (s.burst === 'weapon') s.burst = 'air';
      this.afterChange();
    };
    this.left.querySelectorAll<HTMLButtonElement>('#kind-seg button').forEach((b) => b.onclick = () => {
      s.kind = b.dataset.k as any;
      s.fission = s.kind === 'nuclear' ? (s.yieldKt > 200 ? 0.5 : 1) : 0;
      this.afterChange();
    });
    this.left.querySelectorAll<HTMLButtonElement>('#burst-seg button').forEach((b) => b.onclick = () => {
      if (b.dataset.b === 'custom') s.customH = s.burstHeight();
      s.burst = b.dataset.b as BurstMode; this.afterChange();
    });
    const hob = $('hob');
    hob.oninput = () => { const u = +hob.value / 1000; s.customH = u <= 0 ? 0 : Math.pow(10, u * Math.log10(400000)); s.burst = 'custom'; this.afterChange(); };
    const fis = $('fission');
    fis.oninput = () => { s.fission = +fis.value / 100; this.afterChange(); };
    this.left.querySelectorAll<HTMLButtonElement>('#tod-seg button').forEach((b) => b.onclick = () => { s.setEnv({ night: b.dataset.n === '1' }); this.syncControls(); });
    const bindEnv = (id: string, key: string, f: (v: number) => number) => { const e = $(id); e.oninput = () => { s.setEnv({ [key]: f(+e.value) } as any); this.syncControls(); this.renderRight(); }; };
    bindEnv('wdir', 'windFromDeg', (v) => v);
    bindEnv('wspd', 'windKmh', (v) => v);
    bindEnv('vis', 'visibilityKm', (v) => v);
    bindEnv('hum', 'humidity', (v) => v / 100);
    ($('shelter') as unknown as HTMLSelectElement).onchange = (e) => s.setEnv({ shelterPF: +(e.target as HTMLSelectElement).value });
    $('snow').onchange = () => s.setEnv({ snow: $('snow').checked });
    $('detonate').onclick = () => this.detonate();
    $('reset').onclick = () => { s.reset(); this.closeProbe(); this.renderRight(); this.renderMilestones(); this.syncControls(); };
    $('random-gz').onclick = () => {
      if (!s.city) return;
      s.reset();
      for (let k = 0; k < 50; k++) {
        const r = Math.sqrt(Math.random()) * s.city.buildRadius * 0.45, a = Math.random() * Math.PI * 2;
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (!s.isWater(x, z)) { s.setGZ(x, z); break; }
      }
      this.syncControls(); this.renderRight();
    };
    this.syncControls();
  }

  async detonate() {
    const s = this.sim;
    if (!s.city) return;
    this.closeProbe();
    (this.left.querySelector('#detonate') as HTMLButtonElement).disabled = true;
    await s.detonate();
    (this.left.querySelector('#detonate') as HTMLButtonElement).disabled = false;
    this.ticker.innerHTML = '';
    this.syncControls();
  }

  private afterChange() {
    if (this.sim.sol) this.sim.reset();
    this.sim.refreshPreview();
    this.syncControls();
    this.renderRight();
  }

  refreshAll() { this.syncControls(); this.renderRight(); this.renderMilestones(); this.closeProbe(); }

  updateWeaponCard() {
    const s = this.sim, w = s.weapon;
    const q = (id: string) => this.left.querySelector('#' + id) as HTMLElement;
    q('w-name').textContent = w.name;
    q('w-sub').innerHTML = `<span class="yield-badge">${fmtYield(s.yieldKt)}</span><span class="kind-badge">${KIND_LABEL[s.kind]}</span> &nbsp;${esc(w.country || '')}${w.year ? ' · ' + w.year : ''}`;
    q('w-note').textContent = w.note || '';
  }

  syncControls() {
    const s = this.sim;
    const q = (id: string) => this.left.querySelector('#' + id) as HTMLInputElement;
    if (s.def) {
      q('city-name').textContent = s.def.name;
      q('city-sub').textContent = `${s.def.country} · metro pop. ${s.def.pop >= 1 ? s.def.pop.toFixed(1) + ' M' : Math.round(s.def.pop * 1000) + 'k'}`;
    }
    const dgz = Math.hypot(s.gx, s.gz);
    q('gz-info').textContent = dgz < 50 ? 'city centre' : `${D(dgz)} from centre`;
    this.updateWeaponCard();
    q('yield').value = String(Math.round(((Math.log10(s.yieldKt) + 6) / 14) * 1000));
    q('yield-v').textContent = fmtYield(s.yieldKt);
    this.left.querySelectorAll<HTMLButtonElement>('#kind-seg button').forEach((b) => b.classList.toggle('on', b.dataset.k === s.kind));
    this.left.querySelectorAll<HTMLButtonElement>('#burst-seg button').forEach((b) => b.classList.toggle('on', b.dataset.b === s.burst));
    const h = s.burstHeight();
    q('burst-h').textContent = h < 1 ? 'surface burst' : `${D(h)} above ground`;
    q('hob').value = String(h <= 1 ? 0 : Math.round((Math.log10(h) / Math.log10(400000)) * 1000));
    q('hob-v').textContent = h < 1 ? '0 m' : D(h);
    (q('fis-row') as HTMLElement).style.display = s.kind === 'nuclear' ? '' : 'none';
    q('fission').value = String(Math.round(s.fission * 100));
    q('fission-v').textContent = `${Math.round(s.fission * 100)}%`;
    this.left.querySelectorAll<HTMLButtonElement>('#tod-seg button').forEach((b) => b.classList.toggle('on', (b.dataset.n === '1') === s.env.night));
    q('wdir').value = String(s.env.windFromDeg);
    const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
    q('wdir-v').textContent = `${dirs[Math.round(s.env.windFromDeg / 22.5) % 16]} ${s.env.windFromDeg}°`;
    q('wspd').value = String(s.env.windKmh);
    q('wspd-v').textContent = settings.imperial ? `${Math.round(s.env.windKmh / 1.609)} mph` : `${s.env.windKmh} km/h`;
    q('vis').value = String(s.env.visibilityKm);
    q('vis-v').textContent = D(s.env.visibilityKm * 1000);
    q('hum').value = String(Math.round(s.env.humidity * 100));
    q('hum-v').textContent = `${Math.round(s.env.humidity * 100)}%`;
    q('snow').checked = s.env.snow;
    const det = q('detonate') as unknown as HTMLButtonElement;
    det.querySelector('span')!.textContent = s.sol ? 'DETONATE AGAIN' : 'DETONATE';
  }

  // ------------------------------------------------------------------ right
  renderRight() {
    const s = this.sim;
    const fx: Effects = s.sol ? s.sol.fx : s.effects();
    const radii = fx.radii();
    const popWithin = (r: number) => {
      const c = s.city; if (!c) return 0;
      const P = c.pop, grid = s.env.night ? P.night : P.day, cell = (2 * P.half) / P.res;
      let sum = 0;
      const i0 = Math.max(0, Math.floor((s.gx - r + P.half) / cell)), i1 = Math.min(P.res - 1, Math.floor((s.gx + r + P.half) / cell));
      const j0 = Math.max(0, Math.floor((s.gz - r + P.half) / cell)), j1 = Math.min(P.res - 1, Math.floor((s.gz + r + P.half) / cell));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const x = -P.half + (i + 0.5) * cell, z = -P.half + (j + 0.5) * cell;
        if ((x - s.gx) ** 2 + (z - s.gz) ** 2 < r * r) sum += grid[j * P.res + i];
      }
      return sum;
    };
    const fxList = radii.map((r) => `
      <div class="fx-item" title="${esc(r.desc)}"><span class="dot" style="background:${r.color};color:${r.color}"></span>
        <div class="nm">${esc(r.label)}<small>${esc(r.desc)}</small></div>
        <div class="rv">${D(r.r)}<small>${fmtArea(Math.PI * r.r * r.r, settings.imperial)}</small></div></div>`).join('');
    let html = '';
    if (!s.sol) {
      const p5 = popWithin(fx.rangeForPsi(5)), p1 = popWithin(fx.rangeForPsi(1));
      html += `<div class="sec"><h3>Predicted effects <span class="h-aux">${fmtYield(fx.Y)} · ${fx.h < 1 ? 'surface' : D(fx.h) + ' burst'}</span></h3>
        <div class="fx-list">${fxList}</div></div>
        <div class="sec"><h3>Exposure</h3><div class="kv">
          <span class="k">Population inside 5 psi</span><span class="v">${fmtNum(p5)}</span>
          <span class="k">Population inside 1 psi</span><span class="v">${fmtNum(p1)}</span>
          <span class="k">Mushroom cloud top</span><span class="v">${fx.highAltitude ? '—' : D(fx.cloudTop)}</span>
          <span class="k">Local fallout</span><span class="v">${fx.localFalloutFrac > 0 ? 'Yes — ' + Math.round(fx.localFalloutFrac * 100) + '% of activity' : 'Negligible (airburst)'}</span>
        </div><div class="empty" style="margin-top:10px">Pick a city, a weapon and a burst height, then press <b>DETONATE</b>. Every building, tree, fire and particle is simulated on your device.</div></div>`;
    } else {
      const sol = s.sol, c = sol.cas;
      const tot = c.deaths + c.injuries || 1;
      const bars = [
        ['Blast', c.blast, 'var(--blast)'], ['Burns', c.thermal, 'var(--thermal)'], ['Radiation', c.rad, '#5cff6b'], ['Fire', c.fire, '#ff7a1a'], ['Fallout', c.fallout + c.regionalFallout, '#c46bff'], ['Cancers', c.cancer, '#8ab4ff'],
      ].map(([k, v, col]) => `<div class="bar"><span>${k}</span><div class="track"><div class="fill" style="width:${Math.min(100, ((v as number) / Math.max(c.deaths, 1)) * 100).toFixed(1)}%;background:${col}"></div></div><span class="n">${fmtNum(v as number)}</span></div>`).join('');
      const B = sol.counts;
      let foA = 0; const g = sol.falloutOuter; const cellA = ((2 * g.half) / g.res) ** 2;
      for (let k = 0; k < g.h1.length; k++) if (g.h1[k] > 100) foA += cellA;
      html += `<div class="sec"><h3>Casualties <span class="h-aux" id="cas-t"></span></h3>
        <div class="big-stats"><div class="stat dead"><div class="k">Deaths</div><div class="v" id="c-dead">0</div><div class="s" id="c-dead-s">final ${fmtNum(c.deaths)}</div></div>
        <div class="stat inj"><div class="k">Injured</div><div class="v" id="c-inj">0</div><div class="s">peak ${fmtNum(this.peakInjured())}</div></div></div>
        <svg class="chart" id="chart" viewBox="0 0 300 70" preserveAspectRatio="none"></svg>
        <div class="bars">${bars}</div>
        <div class="kv" style="margin-top:12px">
          <span class="k">Within 20 psi</span><span class="v">${fmtNum(c.withinPsi[0].pop)}</span>
          <span class="k">Within 5 psi</span><span class="v">${fmtNum(c.withinPsi[1].pop)}</span>
          <span class="k">Within 1 psi</span><span class="v">${fmtNum(c.withinPsi[2].pop)}</span>
          <span class="k">${s.env.night ? 'Night-time' : 'Daytime'} population model</span><span class="v">${fmtNum(s.env.night ? s.city!.pop.totalNight : s.city!.pop.totalDay)}</span>
        </div></div>
        <div class="sec"><h3>Structures <span class="h-aux">${B.total.toLocaleString()} simulated</span></h3><div class="kv">
          <span class="k">Destroyed / collapsed</span><span class="v" style="color:#ff7a66">${B.destroyed.toLocaleString()}</span>
          <span class="k">Severely damaged</span><span class="v" style="color:#ffaa66">${B.severe.toLocaleString()}</span>
          <span class="k">Moderately damaged</span><span class="v" style="color:#ffd27a">${B.moderate.toLocaleString()}</span>
          <span class="k">Light damage (glass, roofs)</span><span class="v">${B.light.toLocaleString()}</span>
          <span class="k">Burned</span><span class="v" style="color:#ff8a3a">${B.burned.toLocaleString()}</span>
          <span class="k">Debris fragments tracked</span><span class="v">${sol.debris.n.toLocaleString()}</span>
        </div></div>
        <div class="sec"><h3>Fire &amp; fallout</h3><div class="kv">
          <span class="k">Area burned</span><span class="v">${fmtArea(sol.fire.burnedArea, settings.imperial)}</span>
          <span class="k">Firestorm</span><span class="v" style="color:${sol.fire.firestorm ? '#ff6a2a' : 'inherit'}">${sol.fire.firestorm ? 'YES' : 'No'}</span>
          <span class="k">Fires peak at</span><span class="v">${sol.fire.tPeak ? fmtTime(sol.fire.tPeak) : '—'}</span>
          <span class="k">Fallout &gt;100 rad/h @H+1</span><span class="v">${fx.localFalloutFrac > 0 ? fmtArea(foA, settings.imperial) : 'None'}</span>
          <span class="k">Regional fallout deaths</span><span class="v">${fmtNum(c.regionalFallout)}</span>
          <span class="k">Excess cancers (LNT)</span><span class="v">${fmtNum(c.cancer)}</span>
        </div></div>
        <div class="sec"><h3>Effect radii <span class="h-aux"><label class="toggle"><input type="checkbox" id="rings-t" ${s.ground.ringsVisible ? 'checked' : ''}><span class="sw"></span>rings</label> &nbsp;<label class="toggle"><input type="checkbox" id="fo-t" ${s.ground.falloutVisible ? 'checked' : ''}><span class="sw"></span>fallout</label></span></h3><div class="fx-list">${fxList}</div></div>`;
    }
    this.right.innerHTML = html;
    const rt = this.right.querySelector('#rings-t') as HTMLInputElement | null;
    if (rt) rt.onchange = () => { s.ground.ringsVisible = rt.checked; };
    const ft = this.right.querySelector('#fo-t') as HTMLInputElement | null;
    if (ft) ft.onchange = () => { s.ground.falloutVisible = ft.checked; };
    this.els.dead = this.right.querySelector('#c-dead') as HTMLElement;
    this.els.inj = this.right.querySelector('#c-inj') as HTMLElement;
    this.els.chart = this.right.querySelector('#chart') as HTMLElement;
    if (s.sol && this.els.chart) this.drawChart();
  }

  private peakInjured() {
    const s = this.sim; if (!s.sol) return 0;
    let pk = 0;
    for (const tt of s.sol.cas.binT) pk = Math.max(pk, s.deathsAt(tt).injured);
    return pk;
  }

  private drawChart() {
    const s = this.sim.sol!; const c = s.cas;
    const max = Math.max(1, c.bins[c.bins.length - 1]);
    let d = 'M0,70';
    for (let i = 0; i < c.binT.length; i++) {
      const x = tToU(c.binT[i]) * 300, y = 70 - (c.bins[i] / max) * 64;
      d += ` L${x.toFixed(1)},${y.toFixed(1)}`;
    }
    d += ' L300,70 Z';
    this.els.chart.innerHTML = `<defs><linearGradient id="cg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff5a3c" stop-opacity="0.55"/><stop offset="1" stop-color="#ff5a3c" stop-opacity="0.02"/></linearGradient></defs>
      <path d="${d}" fill="url(#cg)" stroke="#ff7a5c" stroke-width="1.2" vector-effect="non-scaling-stroke"/>
      <line id="chart-cur" x1="0" x2="0" y1="0" y2="70" stroke="#fff" stroke-width="1" vector-effect="non-scaling-stroke" opacity="0.8"/>`;
  }

  // ------------------------------------------------------------------ timeline
  private buildTimeline() {
    const s = this.sim;
    this.tl.innerHTML = `
      <div class="tl-left"><button class="play" id="play" title="Play / pause (Space)"></button>
        <div class="clock"><div class="tt" id="clock">READY</div><div class="ts" id="clock-s">awaiting detonation</div></div></div>
      <div class="tl-mid"><div class="speeds" id="speeds">${SPEEDS.map((sp) => `<button data-s="${sp.id}">${sp.label}</button>`).join('')}</div>
        <div class="scrub" id="scrub"><div class="rail"><div class="prog" id="prog"></div></div><div id="ms"></div><div class="head" id="head"></div><div class="ticks" id="ticks"></div></div></div>
      <div class="tl-right"><div class="seg" id="reb-seg"><button data-r="0" title="Survivors leave; nature reclaims the city">Abandoned</button><button data-r="1" title="The city is rebuilt over the following decades">Rebuilt</button></div>
        <select id="cam" class="chip-btn" style="width:210px"><option value="">Camera…</option><option value="auto">0 · Auto director</option><option value="overview">1 · Overview</option><option value="skyline">2 · Skyline</option><option value="street">3 · Street level</option><option value="top">4 · Top-down</option><option value="orbit">5 · Orbit</option><option value="regional">6 · Regional</option></select></div>`;
    const ticks = [[1, '1 s'], [60, '1 min'], [3600, '1 h'], [86400, '1 day'], [YEAR, '1 yr'], [10 * YEAR, '10 yr'], [100 * YEAR, '100 yr'], [1000 * YEAR, '1,000 yr'], [10000 * YEAR, '10k yr'], [0.1, '0.1 s']] as [number, string][];
    const tk = this.tl.querySelector('#ticks')!;
    tk.innerHTML = ticks.map(([t, l]) => `<span class="tick" style="left:${(tToU(t) * 100).toFixed(2)}%">${l}</span>`).join('');
    this.tl.querySelector<HTMLButtonElement>('#play')!.onclick = () => this.togglePlay();
    this.tl.querySelectorAll<HTMLButtonElement>('#speeds button').forEach((b) => b.onclick = () => { s.speed = b.dataset.s!; if (s.sol) s.playing = true; });
    this.tl.querySelectorAll<HTMLButtonElement>('#reb-seg button').forEach((b) => b.onclick = () => { s.rebuild = b.dataset.r === '1'; s.engine.U.uRebuild.value = s.rebuild ? 1 : 0; });
    (this.tl.querySelector('#cam') as HTMLSelectElement).onchange = (e) => { const v = (e.target as HTMLSelectElement).value; if (v) s.cameraPreset(v); (e.target as HTMLSelectElement).value = ''; };
    const scrub = this.tl.querySelector('#scrub') as HTMLElement;
    const seek = (ev: PointerEvent) => {
      if (!s.sol) return;
      const r = scrub.getBoundingClientRect();
      const u = clamp((ev.clientX - r.left) / r.width, 0, 1);
      s.setTime(u <= 0.001 ? 0.001 : uToT(u));
    };
    scrub.onpointerdown = (ev) => { if (!s.sol) return; this.scrubbing = true; scrub.setPointerCapture(ev.pointerId); s.playing = false; seek(ev); };
    scrub.onpointermove = (ev) => { if (this.scrubbing) seek(ev); };
    scrub.onpointerup = () => { this.scrubbing = false; };
  }

  togglePlay() {
    const s = this.sim;
    if (!s.sol) { this.detonate(); return; }
    if (s.t >= T_MAX) s.setTime(0.001);
    s.playing = !s.playing;
  }

  renderMilestones() {
    const host = this.tl.querySelector('#ms')!;
    const col: Record<string, string> = { blast: '#ff5a3c', thermal: '#ffd23f', fire: '#ff8a1a', rad: '#c46bff', eco: '#3ddc84', info: '#9fb4c8' };
    host.innerHTML = this.sim.milestones.map((m) => `<div class="ms" title="${esc(fmtTime(m.t) + ' — ' + m.text)}" style="left:${(tToU(m.t) * 100).toFixed(2)}%;background:${col[m.kind]}"></div>`).join('');
  }

  pushTicker(text: string, t: number, kind: string) {
    const col: Record<string, string> = { blast: '#ff5a3c', thermal: '#ffd23f', fire: '#ff8a1a', rad: '#c46bff', eco: '#3ddc84', info: '#9fb4c8' };
    const it = el('div', 'tick-item', `<span class="when">${fmtTime(t)}</span><span>${esc(text)}</span>`);
    it.style.borderLeftColor = col[kind] || 'var(--accent)';
    this.ticker.prepend(it);
    while (this.ticker.children.length > 4) this.ticker.lastElementChild!.remove();
    setTimeout(() => { it.classList.add('out'); setTimeout(() => it.remove(), 700); }, 6500);
  }

  // ------------------------------------------------------------------ per frame
  frame() {
    const s = this.sim;
    const q = (id: string) => this.tl.querySelector('#' + id) as HTMLElement;
    const play = q('play');
    const icon = s.playing ? '<svg viewBox="0 0 24 24"><rect x="5" y="4" width="5" height="16" rx="1"/><rect x="14" y="4" width="5" height="16" rx="1"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M7 4 L20 12 L7 20 Z"/></svg>';
    if (play.dataset.icon !== String(s.playing)) { play.innerHTML = icon; play.dataset.icon = String(s.playing); }
    this.tl.querySelectorAll<HTMLButtonElement>('#speeds button').forEach((b) => b.classList.toggle('on', b.dataset.s === s.speed));
    this.tl.querySelectorAll<HTMLButtonElement>('#reb-seg button').forEach((b) => b.classList.toggle('on', (b.dataset.r === '1') === s.rebuild));
    if (s.sol) {
      const t = s.t;
      q('clock').textContent = t < 0 ? 'T−0' : fmtTime(t);
      const y = t / YEAR;
      q('clock-s').textContent = t < 0 ? 'detonation imminent' : y >= 1 ? `year ${Math.floor(y) + 1} after detonation` : t > 86400 ? `${(t / 86400).toFixed(1)} days` : t > 3600 ? `${(t / 3600).toFixed(2)} hours` : `${t.toFixed(t < 10 ? 3 : 1)} seconds`;
      const u = tToU(Math.max(t, 0.0101));
      q('prog').style.width = (t <= 0 ? 0 : u * 100) + '%';
      q('head').style.left = (t <= 0 ? 0 : u * 100) + '%';
      const { dead, injured } = s.deathsAt(t);
      if (this.els.dead) this.els.dead.textContent = fmtNum(dead);
      if (this.els.inj) this.els.inj.textContent = fmtNum(injured);
      const cur = this.right.querySelector('#chart-cur');
      if (cur) { const x = (t <= 0 ? 0 : u * 300).toFixed(1); cur.setAttribute('x1', x); cur.setAttribute('x2', x); }
      const ct = this.right.querySelector('#cas-t'); if (ct) ct.textContent = 'at ' + fmtTime(Math.max(0, t));
    } else {
      q('clock').textContent = 'READY'; q('clock-s').textContent = s.city ? 'awaiting detonation' : 'loading…';
      q('prog').style.width = '0%'; q('head').style.left = '0%';
    }
    if (this.probePt && s.sol && performance.now() - this.lastProbe > 250) this.renderProbe();
  }

  // ------------------------------------------------------------------ probe
  openProbe(x: number, z: number) {
    this.probePt = { x, z };
    this.sim.probe(x, z);
    this.probeEl.classList.remove('hidden');
    this.renderProbe();
  }
  closeProbe() { this.probePt = null; this.probeEl.classList.add('hidden'); this.sim.probeMarker.visible = false; }

  private renderProbe() {
    const s = this.sim, sol = s.sol, pt = this.probePt;
    if (!sol || !pt) return;
    this.lastProbe = performance.now();
    const t = Math.max(s.t, 0);
    const P = pointPhysics(sol, pt.x, pt.z, t);
    const water = s.isWater(pt.x, pt.z);
    const sh = SHELTERS.find((x) => x.id === this.probeShelter) || SHELTERS[0];
    const list = this.probeAll ? SPECIES : SPECIES.filter((x) => ['human', 'child', 'dog', 'cat', 'cow', 'pigeon', 'fish', 'cockroach', 'tardigrade', 'oak'].includes(x.id));
    const fates = list.filter((sp) => water ? true : sp.group !== 'Aquatic').map((sp) => {
      const shelter = sp.group === 'Plant' || sp.group === 'Aquatic' || sp.group === 'Microbe' ? SHELTERS[0] : sh;
      const f = fate(sol, pt.x, pt.z, s.t, sp, shelter, !s.env.night);
      return `<div class="fate"><div class="who">${esc(sp.name)}</div><div class="st st-${f.status}">${esc(f.label)}</div><div class="why">${f.lines.map(esc).join(' ')}</div></div>`;
    }).join('');
    const foNow = P.foRate;
    const prevScroll = this.probeEl.scrollTop;
    this.probeEl.innerHTML = `
      <div class="probe-head"><div class="t">LOCATION PROBE<small>${D(P.r)} from ground zero${water ? ' · on water' : ''}</small></div><button class="x-btn" id="pclose">×</button></div>
      <div class="sec"><div class="kv">
        <span class="k">Peak overpressure</span><span class="v">${P.p >= 0.01 ? P.p.toFixed(P.p < 10 ? 2 : 0) + ' psi' : '—'}</span>
        <span class="k">Peak wind</span><span class="v">${P.wind > 0.1 ? (settings.imperial ? Math.round(P.wind * 2.237) + ' mph' : Math.round(P.wind * 3.6) + ' km/h') : '—'}</span>
        <span class="k">Shock arrival</span><span class="v">${isFinite(P.tArr) ? fmtTime(P.tArr) : '—'}</span>
        <span class="k">Thermal fluence</span><span class="v">${P.q >= 0.01 ? P.q.toFixed(P.q < 10 ? 2 : 0) + ' cal/cm²' : '—'}</span>
        <span class="k">Prompt radiation</span><span class="v">${P.dose >= 0.001 ? (P.dose >= 1 ? P.dose.toFixed(1) + ' Gy' : (P.dose * 1000).toFixed(0) + ' mGy') : '—'}</span>
        <span class="k">Fallout dose rate now</span><span class="v" style="color:${foNow > 10 ? '#c46bff' : 'inherit'}">${foNow > 0.001 ? foNow.toFixed(foNow < 10 ? 2 : 0) + ' rad/h' : '—'}</span>
        <span class="k">Fire reaches here</span><span class="v">${P.fireT < 1e8 ? fmtTime(P.fireT) : 'No'}</span>
      </div></div>
      <div class="sec"><h3>What happens here <span class="h-aux"><label class="toggle"><input type="checkbox" id="pall" ${this.probeAll ? 'checked' : ''}><span class="sw"></span>all species</label></span></h3>
        <select id="pshel" class="chip-btn" style="width:100%;margin-bottom:10px">${SHELTERS.map((x) => `<option value="${x.id}" ${x.id === sh.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
        <div class="fates">${fates}</div>
        <div class="note">Fates assume the creature stays at this spot. Estimates for education only.</div></div>`;
    this.probeEl.scrollTop = prevScroll;
    (this.probeEl.querySelector('#pclose') as HTMLElement).onclick = () => this.closeProbe();
    (this.probeEl.querySelector('#pshel') as HTMLSelectElement).onchange = (e) => { this.probeShelter = (e.target as HTMLSelectElement).value; this.renderProbe(); };
    (this.probeEl.querySelector('#pall') as HTMLInputElement).onchange = (e) => { this.probeAll = (e.target as HTMLInputElement).checked; this.renderProbe(); };
  }
}
