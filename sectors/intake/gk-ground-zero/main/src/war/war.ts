// War Room: a real-time global nuclear exchange. You command one nation's forces and
// defences; rival AIs follow their published doctrines; early-warning false alarms test
// your nerve; interceptors, counterforce strikes, casualties and the climatic aftermath
// (soot, cooling, famine) are tracked.
import * as THREE from 'three';
import { FACTIONS, RIVALS, FLIGHT_S, APOGEE_KM, WORLD_POP, type Faction, type SysKind } from './data';
import { Globe, ll2v, gcDistKm, type Place } from './globe';
import { Effects, fmtNum, fmtYield } from '../physics/effects';
import { esc, el, clamp } from '../core/util';
import type { CityDef } from '../sim/city';

type Scenario = 'crisis' | 'surprise' | 'first';
interface Target { name: string; lat: number; lon: number; kind: 'city' | 'site'; fid: string; place?: number; site?: number; n: number; sys: number }
interface Strike { att: string; def: string; name: string; lat: number; lon: number; yieldKt: number; sys: SysKind; t0: number; t1: number; arc: any; dead: boolean; place?: number; site?: number; checkedMid: boolean; checkedTerm: boolean; detected: boolean; fakes?: boolean }
interface FS { f: Faction; wh: number[]; whStart: number[]; ic: number[]; dead: number; inj: number; atWar: Set<string>; hit: boolean; firstImpact: number; launched: number; destroyedSites: Set<number> }

const ALERTS = [
  { lv: 5, name: 'PEACETIME', col: '#4ade80' }, { lv: 4, name: 'INCREASED READINESS', col: '#a3e635' },
  { lv: 3, name: 'FORCES ON ALERT', col: '#facc15' }, { lv: 2, name: 'NEXT STEP NUCLEAR WAR', col: '#fb923c' }, { lv: 1, name: 'MAXIMUM READINESS', col: '#ef4444' },
];

export class WarRoom {
  globe: Globe;
  root = document.getElementById('war-ui')!;
  me = 'usa';
  scenario: Scenario = 'crisis';
  fs: Map<string, FS> = new Map();
  t = 0; speed = 60; running = false; started = false;
  alert = 5; tension = 0.15;
  targets: Target[] = [];
  strikes: Strike[] = [];
  log: { t: number; msg: string; cls: string }[] = [];
  soot = 0;
  placeAlive = new Map<number, number>();
  placeHits = new Map<number, { n: number; maxY: number }>();
  sootByPlace = new Map<number, number>();
  private fxCache = new Map<number, { r20: number; r5: number; r2: number; r1: number; rign: number }>();
  private pendingDecision: { t: number; deadline: number; from: string; real: boolean; n: number } | null = null;
  private confirming = false;
  private nextEvent = 0;
  private lastImpact = -1;
  private reportShown = false;
  private hover: { name: string; sub: string } | null = null;
  tip = el('div', 'war-tip hidden');
  private aiPlans: { at: number; fid: string; targets: string; frac: number }[] = [];
  onOpenCity: ((c: CityDef, yieldKt: number) => void) | null = null;
  private els: Record<string, HTMLElement> = {};

  constructor(canvas: HTMLCanvasElement, private cities: CityDef[]) {
    this.globe = new Globe(canvas);
    document.getElementById('app')!.appendChild(this.tip);
    canvas.addEventListener('pointermove', (e) => this.onMove(e));
    let down: { x: number; y: number; t: number } | null = null;
    canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
    canvas.addEventListener('pointerup', (e) => {
      if (!this.active || !down) return;
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5 && performance.now() - down.t < 500) this.onClick(e);
      down = null;
    });
  }
  active = false;

  setActive(on: boolean) {
    this.active = on;
    this.globe.controls.enabled = on;
    this.root.classList.toggle('hidden', !on);
    this.tip.classList.add('hidden');
    if (on && !this.started) this.showStart();
  }

  // ------------------------------------------------------------------ setup
  private showStart() {
    this.root.innerHTML = `<div id="modal-war" style="position:absolute;inset:0;z-index:20;display:grid;place-items:center;background:rgba(3,4,6,.55);backdrop-filter:blur(4px)">
      <div class="modal-box" style="height:auto;max-height:88vh;width:min(860px,94vw)"><div class="modal-head"><div class="title"><h2>War Room — choose your nation</h2></div>
      <div class="note">Command a nuclear-armed state on the global stage. Arsenals and defences use open-source estimates. Rival AIs follow their declared doctrines.</div></div>
      <div class="modal-list"><div class="city-grid" id="fac-grid">${FACTIONS.map((f) => {
        const wh = f.systems.reduce((a, s) => a + s.warheads, 0), ic = f.defenses.reduce((a, d) => a + d.interceptors, 0);
        return `<div class="city-card" data-f="${f.id}" style="border-left:3px solid ${f.color}"><div class="cn">${esc(f.name)}</div><div class="cc"><span>${wh.toLocaleString()} deployed warheads</span><span>${ic ? ic + ' interceptors' : 'no BMD'}</span></div></div>`;
      }).join('')}</div>
      <div class="sec" style="border:0;padding:14px 4px 4px"><h3>Scenario</h3><div class="seg" id="scen-seg">
        <button data-s="crisis" class="on">Escalating crisis</button><button data-s="surprise">Surprise attack on you</button><button data-s="first">You strike first</button></div>
        <div class="note" id="scen-note"></div>
        <button class="detonate" id="war-go" style="margin-top:14px"><span>ENTER WAR ROOM</span></button></div></div></div></div>`;
    const notes: Record<string, string> = {
      crisis: 'Tensions are rising. Manage your alert level, watch for early-warning alarms — some will be false — and decide if and when to use your weapons.',
      surprise: 'A rival launches a surprise strike minutes after you take command. Do you launch on warning before their warheads land?',
      first: 'You order a first strike. Choose targets; rivals retaliate with whatever survives. Can any first strike be "won"?',
    };
    const grid = this.root.querySelector('#fac-grid')!;
    const pick = (id: string) => { this.me = id; grid.querySelectorAll('.city-card').forEach((c) => (c as HTMLElement).style.background = (c as HTMLElement).dataset.f === id ? 'rgba(255,106,42,.12)' : ''); };
    pick(this.me);
    grid.addEventListener('click', (e) => { const c = (e.target as HTMLElement).closest('.city-card') as HTMLElement; if (c) pick(c.dataset.f!); });
    const note = this.root.querySelector('#scen-note')!; note.textContent = notes.crisis;
    this.root.querySelectorAll<HTMLButtonElement>('#scen-seg button').forEach((b) => b.onclick = () => {
      this.scenario = b.dataset.s as Scenario; note.textContent = notes[this.scenario];
      this.root.querySelectorAll('#scen-seg button').forEach((x) => x.classList.toggle('on', x === b));
    });
    (this.root.querySelector('#war-go') as HTMLElement).onclick = () => this.start();
  }

  private async start() {
    await this.globe.ready;
    this.started = true; this.running = true; this.reportShown = false;
    this.t = 0; this.soot = 0; this.targets = []; this.strikes = []; this.log = []; this.aiPlans = [];
    this.placeAlive.clear(); this.placeHits.clear(); this.sootByPlace.clear();
    this.globe.clearFx();
    this.globe.places.forEach((p) => this.globe.markCity(p.idx, 0));
    this.fs.clear();
    for (const f of FACTIONS) {
      const wh = f.systems.map((s) => s.warheads);
      this.fs.set(f.id, { f, wh, whStart: wh.slice(), ic: f.defenses.map((d) => d.interceptors), dead: 0, inj: 0, atWar: new Set(), hit: false, firstImpact: -1, launched: 0, destroyedSites: new Set() });
    }
    const me = this.F(this.me);
    const roles: Record<string, string> = {};
    for (const f of FACTIONS) roles[f.id] = f.id === this.me ? 'me' : f.bloc === me.bloc ? 'ally' : (RIVALS[this.me] || []).includes(f.id) || (RIVALS[f.id] || []).includes(this.me) ? 'enemy' : 'neutral';
    this.globe.drawBase(roles);
    this.globe.lookAt(me.capital[0] - 8, me.capital[1] - 15, 3.9);
    this.alert = this.scenario === 'crisis' ? 4 : 3;
    this.tension = this.scenario === 'crisis' ? 0.25 : 0.5;
    this.nextEvent = 120 + Math.random() * 240;
    this.buildUI();
    this.addLog(`You command the nuclear forces of ${me.name}.`, '');
    if (this.scenario === 'surprise') {
      const enemy = this.rivalsOf(this.me)[0];
      if (enemy) this.aiPlans.push({ at: 50 + Math.random() * 60, fid: enemy, targets: 'counterforce+leadership', frac: 0.45 });
      this.addLog('Intelligence reports unusual activity at rival missile bases.', 'hot');
    } else if (this.scenario === 'first') {
      this.addLog('Strike packages are ready. Select targets on the globe and launch.', '');
    } else this.addLog('Diplomatic crisis deepening. Forces placed at increased readiness.', '');
  }

  private F(id: string) { return this.fs.get(id)!.f; }
  private rivalsOf(id: string): string[] {
    const r = new Set([...(RIVALS[id] || [])]);
    for (const [k, v] of Object.entries(RIVALS)) if (v.includes(id)) r.add(k);
    return [...r].filter((x) => this.fs.has(x));
  }
  private allies(id: string): string[] { const b = this.F(id).bloc; return FACTIONS.filter((f) => f.bloc === b && f.id !== id).map((f) => f.id); }
  private ownerOf(lat: number, lon: number): string | null {
    // nearest faction place / site within its territory, using place country codes
    let best: string | null = null, bd = 1e9;
    for (const p of this.globe.places) {
      const fid = FACTIONS.find((f) => f.a3.includes(p.a3))?.id;
      if (!fid) continue;
      const d = gcDistKm([lat, lon], [p.lat, p.lon]);
      if (d < bd) { bd = d; best = fid; }
    }
    return bd < 600 ? best : null;
  }

  // ------------------------------------------------------------------ targeting
  private nearest(lat: number, lon: number): { name: string; sub: string; lat: number; lon: number; kind: 'city' | 'site'; fid: string | null; place?: number; site?: number } | null {
    let best: any = null, bd = 1e9;
    for (const f of FACTIONS) f.sites.forEach((s, i) => { const d = gcDistKm([lat, lon], [s.lat, s.lon]); if (d < bd) { bd = d; best = { name: s.name, sub: f.name + ' · military', lat: s.lat, lon: s.lon, kind: 'site', fid: f.id, site: i }; } });
    const siteD = bd;
    for (const p of this.globe.places) {
      const d = gcDistKm([lat, lon], [p.lat, p.lon]) * (1.2 - Math.min(0.5, Math.log10(p.pop / 1e5) * 0.15));
      if (d < bd) { bd = d; best = { name: p.name, sub: `${p.country} · pop ${fmtNum(p.pop)}${this.placeHits.has(p.idx) ? ' · STRUCK' : ''}`, lat: p.lat, lon: p.lon, kind: 'city', fid: FACTIONS.find((f) => f.a3.includes(p.a3))?.id || null, place: p.idx }; }
    }
    const camD = this.globe.camera.position.length();
    const lim = 60 + (camD - 1) * 350;
    if (best && best.kind === 'site' && siteD > lim) return null;
    return bd < lim ? best : null;
  }
  private onMove(e: PointerEvent) {
    if (!this.active || !this.started) return;
    const ndc = new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    const p = this.globe.pick(ndc);
    const n = p ? this.nearest(p.lat, p.lon) : null;
    if (n) { this.tip.classList.remove('hidden'); this.tip.innerHTML = `<b>${esc(n.name)}</b><br><span style="color:var(--dim)">${esc(n.sub)}</span>`; this.tip.style.left = e.clientX + 'px'; this.tip.style.top = e.clientY + 'px'; }
    else this.tip.classList.add('hidden');
    this.hover = n;
  }
  private onClick(e: PointerEvent) {
    if (!this.started) return;
    const ndc = new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    const p = this.globe.pick(ndc);
    const n = p ? this.nearest(p.lat, p.lon) : null;
    if (!n) return;
    if (n.fid === this.me) { this.addLog(`${n.name} is your own territory.`, ''); return; }
    if (this.targets.some((t) => t.name === n.name)) return;
    this.targets.push({ name: n.name, lat: n.lat, lon: n.lon, kind: n.kind, fid: n.fid || this.ownerOf(n.lat, n.lon) || 'none', place: n.place, site: n.site, n: n.kind === 'site' ? 2 : 1, sys: this.bestSys(n.lat, n.lon) });
    this.renderLeft();
  }
  private bestSys(lat: number, lon: number): number {
    const me = this.fs.get(this.me)!;
    let best = 0, score = -1;
    me.f.systems.forEach((s, i) => {
      if (me.wh[i] <= 0) return;
      const d = gcDistKm([lat, lon], siteOf(me.f, s));
      const range = s.kind === 'icbm' || s.kind === 'slbm' ? 13000 : s.kind === 'irbm' ? 5500 : 9000;
      if (d > range) return;
      const sc = (s.kind === 'icbm' || s.kind === 'slbm' ? 3 : s.kind === 'irbm' ? 2 : 1) + me.wh[i] / 1000;
      if (sc > score) { score = sc; best = i; }
    });
    return best;
  }

  private packageTargets(fid: string, kind: 'counterforce' | 'leadership' | 'cities', count = 20): Target[] {
    const f = this.F(fid);
    const out: Target[] = [];
    if (kind === 'counterforce') f.sites.forEach((s, i) => out.push({ name: s.name, lat: s.lat, lon: s.lon, kind: 'site', fid, site: i, n: s.kind === 'silo' ? 6 : s.kind === 'sub' && Math.abs(s.lat) < 60 && s.name.includes('patrol') ? 0 : 2, sys: 0 }));
    else if (kind === 'leadership') {
      out.push(...this.globe.places.filter((p) => f.a3.includes(p.a3) && p.capital).map((p) => ({ name: p.name, lat: p.lat, lon: p.lon, kind: 'city' as const, fid, place: p.idx, n: 3, sys: 0 })));
      f.sites.forEach((s, i) => { if (s.kind === 'c2') out.push({ name: s.name, lat: s.lat, lon: s.lon, kind: 'site', fid, site: i, n: 3, sys: 0 }); });
    } else {
      const ps = this.globe.places.filter((p) => f.a3.includes(p.a3)).sort((a, b) => b.pop - a.pop).slice(0, count);
      out.push(...ps.map((p) => ({ name: p.name, lat: p.lat, lon: p.lon, kind: 'city' as const, fid, place: p.idx, n: p.pop > 5e6 ? 3 : p.pop > 1e6 ? 2 : 1, sys: 0 })));
    }
    return out.filter((t) => t.n > 0);
  }

  // ------------------------------------------------------------------ launching
  private launch(att: string, tgts: Target[], silent = false) {
    const A = this.fs.get(att)!;
    let n = 0;
    for (const tg of tgts) {
      for (let k = 0; k < tg.n; k++) {
        let si = tg.sys;
        if (A.wh[si] <= 0 || this.outOfRange(A.f, si, tg)) si = A.f.systems.findIndex((s, i) => A.wh[i] > 0 && !this.outOfRange(A.f, i, tg));
        if (si < 0) break;
        const sys = A.f.systems[si];
        A.wh[si]--; A.launched++;
        const from = siteOf(A.f, sys, Math.random());
        const flight = FLIGHT_S[sys.kind] * (0.55 + 0.45 * Math.min(1, gcDistKm(from, [tg.lat, tg.lon]) / 10000)) * (0.95 + Math.random() * 0.1);
        const t0 = this.t + Math.random() * 40 + (sys.kind === 'bomber' ? 600 : 0);
        const def = tg.fid;
        const arc = this.globe.addArc(from, [tg.lat + (Math.random() - 0.5) * 0.15, tg.lon + (Math.random() - 0.5) * 0.15], t0, t0 + flight, APOGEE_KM[sys.kind], A.f.color, sys.kind);
        this.strikes.push({ att, def, name: tg.name, lat: tg.lat, lon: tg.lon, yieldKt: sys.yieldKt, sys: sys.kind, t0, t1: t0 + flight, arc, dead: false, place: tg.place, site: tg.site, checkedMid: false, checkedTerm: false, detected: false });
        n++;
        if (def && def !== 'none') { A.atWar.add(def); this.fs.get(def)?.atWar.add(att); }
      }
    }
    if (n && !silent) this.addLog(`${A.f.short} launches ${n} warhead${n > 1 ? 's' : ''}.`, 'hot');
    if (n) { this.tension = 1; this.alert = 1; }
    return n;
  }
  private outOfRange(f: Faction, si: number, tg: Target) {
    const s = f.systems[si];
    const d = gcDistKm(siteOf(f, s), [tg.lat, tg.lon]);
    const range = s.kind === 'icbm' || s.kind === 'slbm' ? 14000 : s.kind === 'irbm' ? 5500 : 10000;
    return d > range;
  }

  private aiRespond(fid: string, attacker: string, mode: 'massive' | 'proportional' | 'counterforce+leadership') {
    const F = this.fs.get(fid)!;
    if (F.wh.reduce((a, b) => a + b, 0) <= 0) return;
    const enemies = new Set([attacker, ...this.allies(attacker)].filter((x) => x !== fid && this.fs.has(x)));
    const tg: Target[] = [];
    for (const e of enemies) {
      if (mode === 'counterforce+leadership') { tg.push(...this.packageTargets(e, 'counterforce'), ...this.packageTargets(e, 'leadership')); }
      else if (mode === 'massive') { tg.push(...this.packageTargets(e, 'counterforce'), ...this.packageTargets(e, 'leadership'), ...this.packageTargets(e, 'cities', e === attacker ? 60 : 15)); }
      else tg.push(...this.packageTargets(e, 'leadership'), ...this.packageTargets(e, 'cities', 8));
    }
    // scale to available warheads
    const avail = F.wh.reduce((a, b) => a + b, 0);
    const want = tg.reduce((a, t) => a + t.n, 0);
    const frac = mode === 'massive' ? 0.85 : mode === 'proportional' ? 0.35 : 0.5;
    const budget = Math.floor(avail * frac);
    if (want > budget) {
      let left = budget;
      for (const t of tg) { t.n = Math.min(t.n, left); left -= t.n; }
    }
    for (const t of tg) t.sys = this.bestSysFor(F, t);
    const n = this.launch(fid, tg.filter((t) => t.n > 0), true);
    if (n) this.addLog(`${F.f.short} ${mode === 'massive' ? 'retaliates massively' : mode === 'proportional' ? 'retaliates' : 'launches a disarming strike'}: ${n} warheads in flight.`, 'hot');
  }
  private bestSysFor(F: FS, t: Target) {
    let best = 0, sc = -1;
    F.f.systems.forEach((s, i) => { if (F.wh[i] <= 0 || this.outOfRange(F.f, i, t)) return; const v = (s.kind === 'icbm' ? 3 : s.kind === 'slbm' ? 2.5 : s.kind === 'irbm' ? 2 : 1) + F.wh[i] / 2000; if (v > sc) { sc = v; best = i; } });
    return best;
  }

  // ------------------------------------------------------------------ simulation
  update(dtReal: number) {
    if (!this.started) { this.globe.update(this.t, dtReal); return; }
    if (this.running && !this.pendingDecision && !this.confirming) {
      const dt = dtReal * this.speed;
      this.t += dt;
      this.step();
    }
    this.globe.uniforms.uSoot.value = clamp(this.soot / 150, 0, 1);
    this.globe.update(this.t, dtReal);
    this.renderClock();
  }

  private step() {
    const t = this.t;
    // scripted AI plans
    for (const p of this.aiPlans) if (p.at <= t && p.frac > 0) {
      const enemy = p.fid;
      this.aiRespond(enemy, this.me, p.targets as any);
      p.frac = 0;
    }
    // crisis events
    if (this.scenario === 'crisis' && t > this.nextEvent && !this.fs.get(this.me)!.hit && this.strikes.length === 0) {
      this.nextEvent = t + 300 + Math.random() * 600;
      const r = Math.random();
      const rivals = this.rivalsOf(this.me);
      const enemy = rivals[Math.floor(Math.random() * rivals.length)];
      if (enemy) {
        const p = 0.08 + (5 - this.alert) * 0.05 + this.tension * 0.15;
        if (r < p * 0.45) { this.addLog(`${this.F(enemy).short} launches a pre-emptive strike!`, 'hot'); this.aiRespond(enemy, this.me, 'counterforce+leadership'); }
        else if (r < p * 1.6) this.falseAlarm(enemy);
        else {
          const msgs = ['Rival bombers dispersed to forward airfields.', 'Satellite imagery shows SSBNs leaving port.', 'Hotline talks stall.', 'Mobile ICBM regiments leave garrison.', 'Emergency UN Security Council session convened.'];
          this.addLog(msgs[Math.floor(Math.random() * msgs.length)], '');
          this.tension = Math.min(1, this.tension + 0.08);
        }
      }
    }
    // strikes in flight
    for (const s of this.strikes) {
      if (s.dead) continue;
      const u = (t - s.t0) / (s.t1 - s.t0);
      if (u < 0) continue;
      // detection by target's early warning ~90 s after launch
      if (!s.detected && t - s.t0 > 90) {
        s.detected = true;
        if (s.def === this.me) this.warnPlayer(s.att);
        else this.aiDetect(s.def, s.att);
      }
      // midcourse / terminal defence
      if (!s.checkedMid && u > 0.5) { s.checkedMid = true; if (this.intercept(s, 'mid')) continue; }
      if (!s.checkedTerm && u > 0.9) { s.checkedTerm = true; if (this.intercept(s, 'term')) continue; }
      if (u >= 1) this.impact(s);
    }
    // AI retaliation after first impact for no-first-use states
    for (const F of this.fs.values()) {
      if (F.f.id === this.me) continue;
      if (F.hit && F.firstImpact > 0 && t - F.firstImpact > 120 && !F.f.launchOnWarning && F.launched === 0) {
        const attacker = this.lastAttackerOf(F.f.id);
        if (attacker) this.aiRespond(F.f.id, attacker, F.f.doctrine === 'nfu' ? 'proportional' : 'massive');
        F.launched = Math.max(F.launched, 1);
      }
    }
    // end of war → report
    const active = this.strikes.some((s) => !s.dead);
    if (!active && this.lastImpact > 0 && t - this.lastImpact > 1800 && !this.reportShown) { this.reportShown = true; this.showReport(); }
  }

  private lastAttackerOf(fid: string): string | null {
    for (let i = this.strikes.length - 1; i >= 0; i--) if (this.strikes[i].def === fid) return this.strikes[i].att;
    return null;
  }
  private aiDetect(fid: string, att: string) {
    const F = this.fs.get(fid);
    if (!F || F.launched > 0) return;
    if (F.f.launchOnWarning) {
      F.launched = 1;
      setTimeout(() => this.aiRespond(fid, att, 'massive'), 0);
      this.addLog(`${F.f.short} early warning confirms attack — launch on warning.`, 'hot');
    } else this.addLog(`${F.f.short} detects inbound warheads.`, '');
    // allies of the defender respond
    for (const a of this.allies(fid)) {
      if (a === this.me) continue;
      const A = this.fs.get(a)!;
      if (A.launched === 0 && (A.f.doctrine !== 'nfu')) { A.launched = 1; setTimeout(() => this.aiRespond(a, att, 'proportional'), 0); }
    }
  }
  private warnPlayer(att: string) {
    const inbound = this.strikes.filter((s) => s.def === this.me && !s.dead && s.att === att).length;
    const imp = Math.min(...this.strikes.filter((s) => s.def === this.me && !s.dead).map((s) => s.t1));
    this.addLog(`EARLY WARNING: ${inbound} inbound from ${this.F(att).short}. Impact in ${Math.max(0, Math.round((imp - this.t) / 60))} min.`, 'hot');
    if (!this.pendingDecision && this.fs.get(this.me)!.launched === 0) {
      this.pendingDecision = { t: this.t, deadline: imp, from: att, real: true, n: inbound };
      this.showDecision();
    }
  }
  private falseAlarm(from: string) {
    const n = 1 + Math.floor(Math.random() * 5);
    this.addLog(`EARLY WARNING: ${n} ICBM launch${n > 1 ? 'es' : ''} detected from ${this.F(from).short}!`, 'hot');
    this.pendingDecision = { t: this.t, deadline: this.t + 1500, from, real: false, n };
    this.showDecision();
  }
  private showDecision() {
    const d = this.pendingDecision!;
    const box = el('div', 'decision', `<h2>⚠ LAUNCH DETECTED</h2><p>Early-warning systems report <b>${d.n}</b> ballistic missile${d.n > 1 ? 's' : ''} inbound from <b>${esc(this.F(d.from).name)}</b>. Confidence: ${d.real ? 'HIGH' : 'MEDIUM — sensor correlation incomplete'}.</p>
      <div class="cd" id="dec-cd"></div><p style="font-size:12px;color:#a89590">Time pauses while you decide. Your choice will not be undone.</p>
      <div class="btns"><button class="war-btn launch" id="dec-launch">LAUNCH ON WARNING</button><button class="war-btn hold" id="dec-wait">WAIT FOR CONFIRMATION</button></div>`);
    this.root.appendChild(box);
    (box.querySelector('#dec-cd') as HTMLElement).textContent = `Impact in ${Math.max(0, Math.round((d.deadline - this.t) / 60))} min`;
    (box.querySelector('#dec-launch') as HTMLElement).onclick = () => {
      box.remove(); this.pendingDecision = null;
      const tg = [...this.packageTargets(d.from, 'counterforce'), ...this.packageTargets(d.from, 'leadership'), ...this.packageTargets(d.from, 'cities', 25)];
      const me = this.fs.get(this.me)!;
      const avail = me.wh.reduce((a, b) => a + b, 0);
      let left = Math.floor(avail * 0.7);
      for (const t of tg) { t.n = Math.min(t.n, left); left -= t.n; t.sys = this.bestSysFor(me, t); }
      const n = this.launch(this.me, tg.filter((t) => t.n > 0));
      me.launched = Math.max(1, me.launched);
      if (!d.real) { this.addLog(`It was a false alarm — sensor error. Your ${n} warheads cannot be recalled.`, 'hot'); this.aiDetect(d.from, this.me); }
    };
    (box.querySelector('#dec-wait') as HTMLElement).onclick = () => {
      box.remove(); this.pendingDecision = null;
      if (!d.real) { this.addLog('Assessment: FALSE ALARM — sunlight reflecting off high clouds fooled the satellites (cf. Stanislav Petrov, 26 Sep 1983). You saved the world.', 'def'); this.tension = Math.max(0, this.tension - 0.2); }
      else this.addLog('Holding fire while warheads are inbound…', '');
    };
  }

  private intercept(s: Strike, phase: 'mid' | 'term'): boolean {
    const D = this.fs.get(s.def);
    if (!D) return false;
    const u = phase === 'mid' ? 0.5 : 0.9;
    const pos = this.globe.arcPos(s.arc, u);
    const [plat, plon] = [Math.asin(pos.clone().normalize().y) * 180 / Math.PI, 0];
    void plat; void plon;
    for (let i = 0; i < D.f.defenses.length; i++) {
      const df = D.f.defenses[i];
      if (df.phase !== phase || D.ic[i] <= 0) continue;
      const dist = gcDistKm([df.lat, df.lon], [s.lat, s.lon]);
      if (dist > df.rangeKm) continue;
      const shots = Math.min(2, D.ic[i]);
      D.ic[i] -= shots;
      const eff = s.sys === 'icbm' || s.sys === 'slbm' ? 0.75 : 1;
      const pk = 1 - Math.pow(1 - df.pk * eff, shots);
      const ok = Math.random() < pk;
      // interceptor trail
      const ip = this.globe.arcPos(s.arc, u);
      const [ila, ilo] = vToLL(ip);
      this.globe.addArc([df.lat, df.lon], [ila, ilo], this.t - 60, this.t, phase === 'mid' ? 900 : 80, '#7fe7ff', 'icbm');
      if (ok) {
        s.dead = true; this.globe.removeArc(s.arc);
        this.globe.flash(ila, ilo, 0.05, '#b8f3ff', 1.2, this.t);
        if (s.def === this.me || s.att === this.me) this.addLog(`${df.name} intercepts a warhead bound for ${s.name}.`, 'def');
        return true;
      }
      if (s.def === this.me) this.addLog(`${df.name}: intercept failed (${shots} shot${shots > 1 ? 's' : ''}).`, '');
      return false;
    }
    return false;
  }

  private radii(Y: number) {
    let r = this.fxCache.get(Y);
    if (!r) {
      const fx = new Effects({ yieldKt: Y, kind: 'nuclear', fission: 0.5, heightM: Effects.optimalHeight(Y, 'nuclear', 5) }, { visibilityKm: 20, windFromDeg: 270, windKmh: 20, humidity: 0.6, shelterPF: 3, night: false, snow: false });
      r = { r20: fx.rangeForPsi(20) / 1000, r5: fx.rangeForPsi(5) / 1000, r2: fx.rangeForPsi(2) / 1000, r1: fx.rangeForPsi(1) / 1000, rign: fx.rangeForThermal(fx.ignitionThreshold()) / 1000 };
      this.fxCache.set(Y, r);
    }
    return r;
  }

  private impact(s: Strike) {
    s.dead = true;
    this.lastImpact = this.t;
    const D = this.fs.get(s.def);
    const Y = s.yieldKt;
    const R = this.radii(Y);
    this.globe.flash(s.lat, s.lon, 0.03 + Math.cbrt(Y) * 0.012, '#fff4d0', 3, this.t);
    let dead = 0, inj = 0;
    if (s.place != null) {
      const p = this.globe.places[s.place];
      const P0 = p.pop;
      const alive = this.placeAlive.get(p.idx) ?? P0 * 1.15;
      const b = 3 + 5 * Math.sqrt(P0 / 8e6);
      const frac = (r: number) => 1 - (1 + r / b) * Math.exp(-r / b);
      const f20 = frac(R.r20), f5 = frac(R.r5), f2 = frac(R.r2), f1 = frac(R.r1), fi = frac(R.rign);
      const df = f20 * 0.98 + (f5 - f20) * 0.55 + (f2 - f5) * 0.15 + Math.max(0, fi - f5) * 0.08 + (f1 - f2) * 0.02;
      const inf = (f5 - f20) * 0.4 + (f2 - f5) * 0.4 + (f1 - f2) * 0.15;
      dead = alive * Math.min(0.995, df);
      inj = alive * inf;
      this.placeAlive.set(p.idx, Math.max(0, alive - dead));
      const h = this.placeHits.get(p.idx) || { n: 0, maxY: 0 };
      h.n++; h.maxY = Math.max(h.maxY, Y); this.placeHits.set(p.idx, h);
      this.globe.markCity(p.idx, 1);
      // soot from urban mass fires (saturating per city)
      const sootCap = 0.35 * P0 / 1e6 + 0.02;
      const prev = this.sootByPlace.get(p.idx) || 0;
      const add = Math.min(sootCap - prev, 0.035 * Math.pow(Y / 15, 0.4));
      if (add > 0) { this.sootByPlace.set(p.idx, prev + add); this.soot += add; }
      this.globe.scorch(s.lat, s.lon, Math.max(R.r2, 2), false, 270);
    } else {
      // military target: surface burst, counterforce + fallout
      const dens = s.def === 'chn' ? 150 : s.def === 'ind' ? 430 : s.def === 'pak' ? 280 : s.def === 'gbr' ? 280 : s.def === 'fra' ? 120 : s.def === 'rus' ? 9 : s.def === 'usa' ? 36 : 60;
      dead = 0.5 * Y * dens * (0.6 + Math.random() * 0.8);
      inj = dead * 0.8;
      this.globe.scorch(s.lat, s.lon, Math.max(R.r5, 1.5), true, 270);
      if (D && s.site != null) {
        const site = D.f.sites[s.site];
        D.destroyedSites.add(s.site);
        // destroy warheads based at the site
        D.f.systems.forEach((sys, i) => {
          if (!sys.site.includes(s.site!)) return;
          const kill = site.kind === 'silo' ? 0.12 : site.kind === 'mobile' ? 0.05 : site.kind === 'air' ? 0.3 : site.name.includes('patrol') ? 0 : 0.25;
          const k = Math.round(D.wh[i] * kill / Math.max(1, sys.site.length > 1 ? 1 : 1));
          D.wh[i] = Math.max(0, D.wh[i] - k);
        });
      }
    }
    if (D) {
      D.dead += dead; D.inj += inj;
      if (!D.hit) { D.hit = true; D.firstImpact = this.t; if (D.f.id === this.me) this.addLog('Nuclear detonations on your territory.', 'hot'); }
    }
    if (s.att === this.me || s.def === this.me) this.addLog(`${fmtYield(Y)} detonation — ${s.name}: ${fmtNum(dead)} killed.`, s.def === this.me ? 'hot' : '');
  }

  // ------------------------------------------------------------------ UI
  private buildUI() {
    this.root.innerHTML = `<aside id="war-left" class="panel"></aside><aside id="war-right" class="panel"></aside>
      <div id="war-center"><div class="alert" id="alert-badge"></div><div class="war-clock" id="war-clock"></div>
      <div class="speeds" id="war-speeds">${[[0, '❚❚'], [10, '10×'], [60, '60×'], [300, '5 min/s'], [1200, '20 min/s']].map(([v, l]) => `<button data-v="${v}">${l}</button>`).join('')}</div></div>`;
    this.root.querySelectorAll<HTMLButtonElement>('#war-speeds button').forEach((b) => b.onclick = () => { const v = +b.dataset.v!; if (v === 0) this.running = !this.running; else { this.speed = v; this.running = true; } this.renderClock(); });
    this.renderLeft(); this.renderRight();
  }

  private renderClock() {
    const c = this.root.querySelector('#war-clock') as HTMLElement | null;
    if (!c) return;
    const h = Math.floor(this.t / 3600), m = Math.floor((this.t % 3600) / 60), s = Math.floor(this.t % 60);
    c.textContent = `T+${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}  ·  ${this.strikes.filter((x) => !x.dead && x.t0 <= this.t).length} in flight`;
    const a = ALERTS.find((x) => x.lv === this.alert)!;
    const ab = this.root.querySelector('#alert-badge') as HTMLElement;
    ab.innerHTML = `<span>ALERT</span><span class="lv" style="color:${a.col}">${a.lv}</span><span style="color:${a.col}">${a.name}</span>`;
    ab.style.borderColor = a.col;
    this.root.querySelectorAll<HTMLButtonElement>('#war-speeds button').forEach((b) => b.classList.toggle('on', +b.dataset.v! === 0 ? !this.running : this.running && +b.dataset.v! === this.speed));
    if (performance.now() - (this.els._r as any || 0) > 500) { (this.els as any)._r = performance.now(); this.renderRight(); this.renderArsenal(); }
  }

  private renderLeft() {
    const L = this.root.querySelector('#war-left') as HTMLElement;
    if (!L) return;
    const me = this.fs.get(this.me)!;
    const enemies = this.rivalsOf(this.me);
    L.innerHTML = `<div class="sec"><h3>Command <span class="h-aux" style="color:${me.f.color}">${esc(me.f.name)}</span></h3>
        <div class="seg" id="alert-seg">${ALERTS.map((a) => `<button data-a="${a.lv}" title="${a.name}">${a.lv}</button>`).join('')}</div>
        <div class="note">Higher readiness lets you strike faster but alarms your rivals.</div></div>
      <div class="sec"><h3>Arsenal <span class="h-aux" id="wh-total"></span></h3><div class="kv" id="arsenal"></div>
        <h3 style="margin-top:14px">Missile defence</h3><div class="kv" id="defense"></div></div>
      <div class="sec"><h3>Targets <span class="h-aux">click the globe</span></h3>
        <div class="row" style="margin-top:0"><select id="pkg-f" class="chip-btn" style="flex:1">${enemies.map((e) => `<option value="${e}">${esc(this.F(e).name)}</option>`).join('')}${FACTIONS.filter((f) => f.id !== this.me && !enemies.includes(f.id)).map((f) => `<option value="${f.id}">${esc(f.name)}</option>`).join('')}</select></div>
        <div class="seg" id="pkg-seg"><button data-p="counterforce">Military</button><button data-p="leadership">Leadership</button><button data-p="cities">Cities</button></div>
        <div class="target-list" id="tlist" style="margin-top:10px"></div>
        <button class="war-btn launch" id="w-launch">LAUNCH STRIKE</button>
        <div class="reset-row"><button class="small-btn" id="w-clear">Clear targets</button><button class="small-btn" id="w-new">New scenario</button></div></div>`;
    L.querySelectorAll<HTMLButtonElement>('#alert-seg button').forEach((b) => {
      b.classList.toggle('on', +b.dataset.a! === this.alert);
      b.onclick = () => { const v = +b.dataset.a!; if (v < this.alert) this.tension = Math.min(1, this.tension + 0.1 * (this.alert - v)); this.alert = v; this.addLog(`Alert level set to ${v} — ${ALERTS.find((a) => a.lv === v)!.name}.`, ''); this.renderLeft(); };
    });
    L.querySelectorAll<HTMLButtonElement>('#pkg-seg button').forEach((b) => b.onclick = () => {
      const fid = (L.querySelector('#pkg-f') as HTMLSelectElement).value;
      for (const t of this.packageTargets(fid, b.dataset.p as any, 15)) if (!this.targets.some((x) => x.name === t.name)) { t.sys = this.bestSys(t.lat, t.lon); this.targets.push(t); }
      this.renderLeft();
    });
    const tl = L.querySelector('#tlist') as HTMLElement;
    const total = this.targets.reduce((a, t) => a + t.n, 0);
    tl.innerHTML = this.targets.length ? this.targets.map((t, i) => `<div class="trow"><div><b>${esc(t.name)}</b><div style="color:var(--dim2);font-size:11px">${t.kind === 'site' ? 'military' : 'city'} · ${esc(me.f.systems[t.sys]?.name || '')}</div></div>
      <div style="display:flex;gap:6px;align-items:center"><span class="x" data-dec="${i}">−</span><span style="font-family:var(--mono)">${t.n}</span><span class="x" data-inc="${i}">+</span><span class="x" data-del="${i}">×</span></div></div>`).join('') : '<div class="empty">No targets selected. Click a city or base on the globe, or add a package above.</div>';
    tl.onclick = (e) => {
      const d = (e.target as HTMLElement).dataset;
      if (d.dec) this.targets[+d.dec].n = Math.max(1, this.targets[+d.dec].n - 1);
      else if (d.inc) this.targets[+d.inc].n = Math.min(20, this.targets[+d.inc].n + 1);
      else if (d.del) this.targets.splice(+d.del, 1);
      else return;
      this.renderLeft();
    };
    const lb = L.querySelector('#w-launch') as HTMLButtonElement;
    lb.textContent = total ? `LAUNCH ${total} WARHEAD${total > 1 ? 'S' : ''}` : 'LAUNCH STRIKE';
    lb.disabled = !total;
    lb.onclick = () => {
      if (this.confirming || this.pendingDecision) return;
      this.confirming = true;
      const box = el('div', 'decision', `<h2>AUTHORISE LAUNCH</h2><p>Release <b>${total}</b> nuclear warhead${total > 1 ? 's' : ''} against <b>${this.targets.length}</b> target${this.targets.length > 1 ? 's' : ''}? Once launched they cannot be recalled.</p>
        <p style="font-size:12px;color:#a89590">Time pauses while you decide.</p>
        <div class="btns"><button class="war-btn launch" id="auth-go">AUTHORISE</button><button class="war-btn hold" id="auth-no">STAND DOWN</button></div>`);
      this.root.appendChild(box);
      (box.querySelector('#auth-no') as HTMLElement).onclick = () => { box.remove(); this.confirming = false; };
      (box.querySelector('#auth-go') as HTMLElement).onclick = () => {
        box.remove(); this.confirming = false;
        this.launch(this.me, this.targets);
        this.fs.get(this.me)!.launched = Math.max(1, this.fs.get(this.me)!.launched);
        this.targets = [];
        this.renderLeft();
      };
    };
    (L.querySelector('#w-clear') as HTMLElement).onclick = () => { this.targets = []; this.renderLeft(); };
    (L.querySelector('#w-new') as HTMLElement).onclick = () => { this.root.querySelectorAll('.decision').forEach((b) => b.remove()); this.confirming = false; this.pendingDecision = null; this.started = false; this.running = false; this.globe.clearFx(); this.showStart(); };
    this.renderArsenal();
  }

  private renderArsenal() {
    const me = this.fs.get(this.me); if (!me) return;
    const A = this.root.querySelector('#arsenal') as HTMLElement, Df = this.root.querySelector('#defense') as HTMLElement, T = this.root.querySelector('#wh-total') as HTMLElement;
    if (!A) return;
    A.innerHTML = me.f.systems.map((s, i) => `<span class="k">${esc(s.name)} <span style="color:var(--dim2)">${fmtYield(s.yieldKt)}</span></span><span class="v">${me.wh[i]} / ${me.whStart[i]}</span>`).join('');
    Df.innerHTML = me.f.defenses.length ? me.f.defenses.map((d, i) => `<span class="k">${esc(d.name)}</span><span class="v">${me.ic[i]}</span>`).join('') : '<span class="k">None</span><span class="v">—</span>';
    T.textContent = `${me.wh.reduce((a, b) => a + b, 0).toLocaleString()} ready`;
  }

  private renderRight() {
    const Rr = this.root.querySelector('#war-right') as HTMLElement;
    if (!Rr) return;
    const rows = [...this.fs.values()].filter((F) => F.dead > 0 || F.launched > 0).sort((a, b) => b.dead - a.dead);
    const totalDead = rows.reduce((a, F) => a + F.dead, 0), totalInj = rows.reduce((a, F) => a + F.inj, 0);
    const dT = -2.6 * Math.log(1 + this.soot / 7);
    const famine = WORLD_POP * 0.85 * (1 - Math.exp(-this.soot / 110));
    const struck = [...this.placeHits.entries()].sort((a, b) => this.globe.places[b[0]].pop - this.globe.places[a[0]].pop).slice(0, 14);
    const prev = Rr.scrollTop;
    Rr.innerHTML = `<div class="sec"><h3>Global toll</h3><div class="big-stats"><div class="stat dead"><div class="k">Killed</div><div class="v">${fmtNum(totalDead)}</div></div><div class="stat inj"><div class="k">Injured</div><div class="v">${fmtNum(totalInj)}</div></div></div>
      <div class="kv" style="margin-top:10px"><span class="k">Detonations</span><span class="v">${this.strikes.filter((s) => s.dead && s.t1 <= this.t + 1).length}</span>
      <span class="k">Soot in stratosphere</span><span class="v">${this.soot.toFixed(1)} Tg</span>
      <span class="k">Global cooling (yrs 1–3)</span><span class="v" style="color:${dT < -1 ? '#7ad7ff' : 'inherit'}">${dT.toFixed(1)} °C</span>
      <span class="k">Projected famine deaths</span><span class="v" style="color:${famine > 1e8 ? '#ff7a66' : 'inherit'}">${fmtNum(famine)}</span></div></div>
      <div class="sec"><h3>By nation</h3>${rows.length ? rows.map((F) => `<div class="faction"><span class="fn" style="color:${F.f.color}">${esc(F.f.name)}</span><span class="fs">${fmtNum(F.dead)} dead · ${F.wh.reduce((a, b) => a + b, 0)} wh left</span></div>`).join('') : '<div class="empty">No exchanges yet.</div>'}</div>
      ${struck.length ? `<div class="sec"><h3>Struck cities <span class="h-aux">open in 3D</span></h3>${struck.map(([i, h]) => { const p = this.globe.places[i]; const c = this.matchCity(p); return `<div class="trow"><div><b>${esc(p.name)}</b><div style="color:var(--dim2);font-size:11px">${h.n}× · max ${fmtYield(h.maxY)}</div></div>${c ? `<button class="small-btn" data-open="${c.id}" data-y="${h.maxY}">3D ›</button>` : '<span style="color:var(--dim2);font-size:11px">—</span>'}</div>`; }).join('')}</div>` : ''}
      <div class="sec"><h3>Event log</h3><div class="war-log">${this.log.slice(-40).reverse().map((l) => `<div class="le ${l.cls}"><span class="lt">T+${fmtClock(l.t)}</span>${esc(l.msg)}</div>`).join('')}</div></div>`;
    Rr.scrollTop = prev;
    Rr.querySelectorAll<HTMLButtonElement>('[data-open]').forEach((b) => b.onclick = () => {
      const c = this.cities.find((x) => x.id === b.dataset.open);
      if (c) this.onOpenCity?.(c, +b.dataset.y!);
    });
  }
  private matchCity(p: Place): CityDef | null {
    let best: CityDef | null = null, bd = 40;
    for (const c of this.cities) { const d = gcDistKm([p.lat, p.lon], [c.lat, c.lon]); if (d < bd) { bd = d; best = c; } }
    return best;
  }
  private addLog(msg: string, cls: string) { this.log.push({ t: this.t, msg, cls }); this.renderRight(); }

  private showReport() {
    const rows = [...this.fs.values()].filter((F) => F.dead > 0).sort((a, b) => b.dead - a.dead);
    const totalDead = rows.reduce((a, F) => a + F.dead, 0);
    const dT = -2.6 * Math.log(1 + this.soot / 7);
    const famine = WORLD_POP * 0.85 * (1 - Math.exp(-this.soot / 110));
    const box = el('div', 'decision report', `<h2 style="color:#ffb347">AFTERMATH</h2>
      <p>The exchange lasted ${fmtDur(this.lastImpact)}. <b>${fmtNum(totalDead)}</b> people were killed directly by blast, fire and radiation.</p>
      <div class="kv" style="text-align:left;margin:14px 0">${rows.map((F) => `<span class="k" style="color:${F.f.color}">${esc(F.f.name)}</span><span class="v">${fmtNum(F.dead)}</span>`).join('')}</div>
      <p>Firestorms lofted <b>${this.soot.toFixed(1)} Tg</b> of soot into the stratosphere, cooling the planet by about <b>${Math.abs(dT).toFixed(1)} °C</b> for several years${this.soot > 30 ? ' — a nuclear winter that collapses harvests across the Northern Hemisphere' : this.soot > 4 ? ' — enough to trigger crop failures worldwide' : ''}.</p>
      <p>Projected deaths from famine over the next two years: <b style="color:#ff7a66">${fmtNum(famine)}</b> (after Xia et al., <i>Nature Food</i> 2022).</p>
      <div class="btns" style="margin-top:16px"><button class="war-btn hold" id="rep-close">CLOSE</button><button class="war-btn launch" id="rep-new">NEW SCENARIO</button></div>`);
    this.root.appendChild(box);
    (box.querySelector('#rep-close') as HTMLElement).onclick = () => box.remove();
    (box.querySelector('#rep-new') as HTMLElement).onclick = () => { box.remove(); this.started = false; this.running = false; this.globe.clearFx(); this.showStart(); };
  }
}

function siteOf(f: Faction, s: { site: number[] }, r = 0.5): [number, number] {
  const i = s.site[Math.min(s.site.length - 1, Math.floor(r * s.site.length))];
  const st = f.sites[i] || f.sites[0];
  return [st.lat + (Math.random() - 0.5) * 1.5, st.lon + (Math.random() - 0.5) * 1.5];
}
function vToLL(v: THREE.Vector3): [number, number] {
  const n = v.clone().normalize();
  const lat = (Math.asin(n.y) * 180) / Math.PI;
  let lon = (Math.atan2(n.z, -n.x) * 180) / Math.PI - 180;
  if (lon < -180) lon += 360;
  return [lat, lon];
}
function fmtDur(t: number) { const h = Math.floor(t / 3600), m = Math.round((t % 3600) / 60); return h ? `${h} h ${m} min` : `${m} min`; }
function fmtClock(t: number) { const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60); return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`; }
export { ll2v };
