// Orchestrates the 3D city simulator: city loading, weapon/burst/environment settings,
// detonation solve, the timeline clock, and per-frame updates of every render layer.
import * as THREE from 'three';
import { Engine } from '../render/engine';
import { Ground, detailTexture } from '../render/ground';
import { BuildingLayer } from '../render/buildings';
import { TreeLayer } from '../render/trees';
import { DebrisLayer } from '../render/debris';
import { ParticleLayers } from '../render/particles';
import { Explosion } from '../render/explosion';
import { Audio } from '../render/audio';
import { Labels } from '../render/labels';
import { loadCity, type City, type CityDef, sampleRaster } from '../sim/city';
import { solve, type Solution } from '../sim/solver';
import { Effects, type Environment, type WeaponKind, fmtDist, fmtTime } from '../physics/effects';
import { WEAPONS, type Weapon } from '../data/weapons';
import { YEAR, clamp, smoothstep } from '../core/util';

export type BurstMode = 'weapon' | 'air' | 'surface' | 'custom';
export interface Milestone { t: number; text: string; kind: 'blast' | 'thermal' | 'fire' | 'rad' | 'eco' | 'info' }

export const SPEEDS: { id: string; label: string; rate: number }[] = [
  { id: 'auto', label: 'AUTO', rate: 0 },
  { id: '0.05', label: '1/20×', rate: 0.05 },
  { id: '1', label: '1×', rate: 1 },
  { id: '10', label: '10×', rate: 10 },
  { id: '100', label: '100×', rate: 100 },
  { id: 'h', label: '1 h/s', rate: 3600 },
  { id: 'd', label: '1 day/s', rate: 86400 },
  { id: 'y', label: '1 yr/s', rate: YEAR },
  { id: 'c', label: '100 yr/s', rate: 100 * YEAR },
];
export const T_MAX = 10000 * YEAR;

export class Simulator {
  engine: Engine;
  ground: Ground; buildings: BuildingLayer; trees: TreeLayer; debris: DebrisLayer; particles: ParticleLayers; explosion: Explosion;
  audio = new Audio();
  labels: Labels;
  city: City | null = null;
  def: CityDef | null = null;
  weapon: Weapon = WEAPONS[0];
  yieldKt = 15; kind: WeaponKind = 'nuclear'; fission = 1; erw = false;
  burst: BurstMode = 'weapon'; customH = 500;
  env: Environment = { visibilityKm: 30, windFromDeg: 270, windKmh: 24, humidity: 0.6, shelterPF: 3, night: false, snow: false };
  gx = 0; gz = 0;
  sol: Solution | null = null;
  t = -1; playing = false; speed = 'auto';
  rebuild = false;
  milestones: Milestone[] = [];
  private lastMs = -1;
  onMilestone: ((m: Milestone) => void) | null = null;
  onSolved: ((s: Solution) => void) | null = null;
  onTick: (() => void) | null = null;
  onStatus: ((s: string | null) => void) | null = null;
  private boomDone = false;
  reticle: THREE.Group;
  probeMarker: THREE.Group;
  autoRotate = false;
  /** cinematic camera that pulls back as the cloud rises; any user input turns it off */
  autoCam = false;
  busy = false;

  constructor(canvas: HTMLCanvasElement, flashEl: HTMLDivElement, labelRoot: HTMLElement) {
    this.engine = new Engine(canvas);
    const detail = detailTexture();
    this.ground = new Ground(this.engine, detail);
    this.buildings = new BuildingLayer(this.engine);
    this.trees = new TreeLayer(this.engine);
    this.debris = new DebrisLayer(this.engine);
    this.particles = new ParticleLayers(this.engine, detail);
    this.explosion = new Explosion(this.engine, detail, flashEl);
    this.labels = new Labels(this.engine, labelRoot);
    this.reticle = makeReticle();
    this.engine.scene.add(this.reticle);
    this.probeMarker = makeProbe();
    this.probeMarker.visible = false;
    this.engine.scene.add(this.probeMarker);
    this.setWeapon(WEAPONS[0]);
  }

  // ------------------------------------------------------------------ settings
  setWeapon(w: Weapon) {
    this.weapon = w;
    this.yieldKt = w.yieldKt; this.kind = w.kind; this.fission = w.fission; this.erw = !!w.erw;
    this.burst = 'weapon';
    this.refreshPreview();
  }
  burstHeight(): number {
    const Y = this.yieldKt, k = this.kind;
    if (this.burst === 'surface') return 0;
    if (this.burst === 'custom') return this.customH;
    if (this.burst === 'air') return Effects.optimalHeight(Y, k, 5);
    const b = this.weapon.burst;
    if (b === 'surf') return 0;
    if (b === 'air') return k === 'conventional' || k === 'thermobaric' ? Math.max(1, Effects.optimalHeight(Y, k, 20) * 0.2) : Effects.optimalHeight(Y, k, 5);
    return b;
  }
  effects(): Effects {
    return new Effects({ yieldKt: this.yieldKt, kind: this.kind, fission: this.fission, erw: this.erw, heightM: this.burstHeight() }, this.env);
  }
  refreshPreview() {
    if (!this.city || this.sol) return;
    const fx = this.effects();
    this.ground.setPreview(fx, this.gx, this.gz);
    this.reticle.position.set(this.gx, 0, this.gz);
    const r = Math.max(60, fx.rangeForPsi(5) || fx.fireballMax * 2);
    this.reticle.scale.setScalar(r);
  }
  setEnv(patch: Partial<Environment>) {
    const nightChanged = patch.night !== undefined && patch.night !== this.env.night;
    Object.assign(this.env, patch);
    if (nightChanged) this.engine.setTimeOfDay(this.env.night);
    this.applyEnvUniforms();
    this.refreshPreview();
  }
  private applyEnvUniforms() {
    const U = this.engine.U;
    const a = ((this.env.windFromDeg + 180) * Math.PI) / 180;
    const u = this.env.windKmh / 3.6;
    U.uWind.value.set(Math.sin(a) * u, -Math.cos(a) * u);
    U.uSnow.value = this.env.snow ? 1 : 0;
    this.engine.fogBase = 3.912 / (Math.max(0.5, this.env.visibilityKm) * 1000);
  }
  setGZ(x: number, z: number) {
    if (this.sol) return;
    this.gx = x; this.gz = z;
    this.refreshPreview();
  }

  // ------------------------------------------------------------------ city
  async loadCity(def: CityDef) {
    if (this.busy) return;
    this.busy = true;
    try {
      this.reset(false);
      this.def = def;
      const q = this.engine.q;
      this.onStatus?.('Loading ' + def.name + '…');
      const city = await loadCity(def, { buildings: q.buildings, trees: q.trees }, (s) => this.onStatus?.(s));
      this.onStatus?.('Building scene…');
      await new Promise((r) => setTimeout(r, 0));
      this.city = city;
      this.ground.setCity(city);
      this.buildings.setCity(city);
      this.trees.setCity(city, Math.floor(q.trees * 0.5));
      this.labels.setCity(city);
      this.gx = 0; this.gz = 0;
      // the midday sun stands to the south in the northern hemisphere and to the north in the southern
      const south = def.lat < 0;
      this.engine.sunAz = south ? 200 : 20;
      this.engine.setTimeOfDay(this.env.night);
      this.applyEnvUniforms();
      this.refreshPreview();
      const camAz = south ? 215 : 35;
      this.engine.camera.position.set(Math.sin((camAz * Math.PI) / 180) * 8600, 3600, Math.cos((camAz * Math.PI) / 180) * 8600);
      this.engine.controls.target.set(0, 0, 0);
      this.engine.flyTo(new THREE.Vector3(0, 0, 0), 4800, 58, camAz, 0.01);
    } finally {
      this.busy = false;
      this.onStatus?.(null);
    }
  }

  // ------------------------------------------------------------------ detonation
  async detonate() {
    if (!this.city || this.busy) return;
    this.audio.ensure();
    if (this.sol) this.reset(false);
    this.busy = true;
    this.onStatus?.('Solving blast, thermal, fire, fallout & casualty fields…');
    await new Promise((r) => setTimeout(r, 30));
    try {
      const fx = this.effects();
      const q = this.engine.q;
      const t0 = performance.now();
      const sol = solve(this.city, fx, this.gx, this.gz, { debris: q.debris, dust: q.dust, smoke: q.smoke }, !this.env.night, this.rebuild);
      console.info(`[GK] solve ${(performance.now() - t0).toFixed(0)} ms — ${sol.debris.n} debris, ${sol.dust.n} dust, ${sol.smoke.n} smoke`);
      this.sol = sol;
      this.ground.setSolution(sol);
      this.buildings.setSolution(sol);
      this.trees.setSolution(sol);
      this.debris.setSolution(sol);
      this.particles.setSolution(sol);
      this.explosion.setSolution(sol, q.cloud);
      const U = this.engine.U;
      U.uGZ.value.set(this.gx, fx.h, this.gz);
      U.uActive.value = 1;
      this.reticle.visible = false;
      this.milestones = buildMilestones(sol, this.city);
      this.lastMs = -1;
      this.boomDone = false;
      this.t = -0.4;
      this.playing = true;
      this.speed = 'auto';
      // frame the action: start close on the city, then the director pulls back with the cloud
      const r = Math.max(fx.rangeForPsi(5), fx.fireballMax * 4, 350);
      const target = new THREE.Vector3(this.gx, fx.highAltitude ? 0 : Math.min(fx.h + fx.fireballMax, r * 0.4), this.gz);
      this.engine.flyTo(target, clamp(r * 2.6, 900, 400000), 72, undefined, 1.1);
      this.autoCam = true;
      this.ground.ringsVisible = false;
      this.onSolved?.(sol);
    } finally {
      this.busy = false;
      this.onStatus?.(null);
    }
  }

  reset(keepCity = true) {
    this.sol = null;
    this.t = -1; this.playing = false;
    const U = this.engine.U;
    U.uActive.value = 0; U.uT.value = -1; U.uYears.value = 0; U.uShockR.value = 0; U.uBlackout.value = 0; U.uPowerR.value = 0;
    this.ground.setSolution(null);
    this.buildings.setSolution(null);
    this.trees.setSolution(null);
    this.debris.setSolution(null);
    this.particles.setSolution(null);
    this.explosion.setSolution(null, 0);
    this.explosion.update(-1);
    this.reticle.visible = true;
    this.probeMarker.visible = false;
    this.autoCam = false;
    this.ground.ringsVisible = true;
    this.milestones = [];
    this.engine.extraFog = 0;
    this.audio.setFire(0);
    if (keepCity) this.refreshPreview();
  }

  setTime(t: number) {
    this.t = clamp(t, -1, T_MAX);
    this.lastMs = this.milestones.findIndex((m) => m.t > this.t) - 1;
    if (this.lastMs < -1) this.lastMs = this.milestones.length - 1;
    this.boomDone = this.sol ? this.t > this.sol.fx.arrival(this.camRange()) : false;
  }

  private camRange() {
    const c = this.engine.camera.position;
    return Math.hypot(c.x - this.gx, c.z - this.gz);
  }

  /** Cumulative deaths and people currently injured at time t. */
  deathsAt(t: number): { dead: number; injured: number } {
    const s = this.sol;
    if (!s || t <= 0) return { dead: 0, injured: 0 };
    const c = s.cas, T = c.binT, n = T.length;
    const at = (arr: Float32Array, tt: number) => {
      let i = 0;
      while (i < n && T[i] < tt) i++;
      if (i >= n) return arr[n - 1];
      const t0 = i === 0 ? 0.05 : T[i - 1], v0 = i === 0 ? 0 : arr[i - 1];
      const u = clamp((Math.log(Math.max(tt, 1e-3)) - Math.log(t0)) / (Math.log(T[i]) - Math.log(t0)), 0, 1);
      return v0 + (arr[i] - v0) * u;
    };
    const dead = at(c.bins, t);
    const injCum = at(c.injBins, t), injTot = Math.max(1, c.injBins[n - 1]);
    // burn and radiation victims count as injured until they die over the following weeks
    const hit = injCum / injTot;
    const pending = (c.thermal + c.rad) * hit * (1 - smoothstep(3 * 3600, 35 * 86400, t));
    // survivors recover over weeks to months
    const recover = Math.exp(-Math.max(0, t - 7 * 86400) / (110 * 86400));
    return { dead, injured: injCum * recover + pending };
  }

  tick(dt: number) {
    const U = this.engine.U;
    U.uTime.value += dt;
    if (this.sol && this.playing) {
      let rate: number;
      if (this.speed === 'auto') {
        const k = 0.22 + 0.2 * smoothstep(60, 7200, this.t);
        rate = Math.max(0.035, k * Math.max(0, this.t));
        if (this.t < 0) rate = 0.4;
      } else rate = SPEEDS.find((s) => s.id === this.speed)?.rate ?? 1;
      this.t = Math.min(T_MAX, this.t + rate * dt);
      if (this.t >= T_MAX) this.playing = false;
    }
    const t = this.t;
    U.uT.value = t;
    U.uYears.value = t / YEAR;
    const sol = this.sol;
    if (sol) {
      const fx = sol.fx;
      // grid failure
      const big = fx.Y > 0.5 || fx.highAltitude;
      U.uPowerR.value = t > 0 ? Math.min(fx.shockRadiusAt(t), fx.rangeForPsi(0.6) || 0) : 0;
      U.uBlackout.value = fx.highAltitude && t > 0 ? 1 : big ? smoothstep(8, 40, t) * (fx.Y > 5 ? 1 : 0.6) : 0;
      // milestones
      while (this.lastMs + 1 < this.milestones.length && this.milestones[this.lastMs + 1].t <= t) {
        this.lastMs++;
        if (this.playing) this.onMilestone?.(this.milestones[this.lastMs]);
      }
      // the sound of the blast arrives at the listener
      const camR = this.camRange();
      if (!this.boomDone && this.playing && t > fx.arrival(camR)) {
        this.boomDone = true;
        const p = fx.overpressure(camR);
        this.audio.boom(clamp(0.25 + Math.log10(1 + p * 4) * 0.45, 0, 1), fx.Y > 5);
      }
      // atmosphere darkens with dust and smoke
      const smokeLoad = sol.fire.burnedArea > 0 ? smoothstep(sol.fire.tPeak * 0.05, sol.fire.tPeak * 0.6, t) * (1 - smoothstep(sol.fire.tPeak * 1.5, sol.fire.tPeak * 6, t)) : 0;
      const dustLoad = t > 0 ? smoothstep(0, 20, t) * (1 - smoothstep(600, 7200, t)) * Math.min(1, Math.log10(1 + fx.Y) / 3) : 0;
      this.engine.extraFog = (smokeLoad * Math.min(1, sol.fire.burnedArea / 2e8) * 1.5e-4 + dustLoad * 6e-5);
      // fire roar if camera is near burning area
      this.audio.setFire(this.playing ? smokeLoad * 0.3 : 0);
    }
    if (this.autoCam && sol && !this.engine.flying) this.direct(dt);
    this.ground.update(t);
    this.explosion.update(t);
    this.particles.update();
    this.labels.update();
    if (this.autoRotate && !this.engine.controls.enabled === false) this.engine.controls.autoRotate = true;
    this.engine.controls.autoRotate = this.autoRotate;
    this.engine.controls.autoRotateSpeed = 0.35;
    this.onTick?.();
  }

  /** Auto-director: keep the fireball and rising cloud framed, then hold a wide shot. */
  private direct(dt: number) {
    const sol = this.sol!, fx = sol.fx, t = Math.max(0, this.t);
    if (t > 2700) { this.autoCam = false; return; }
    const E = this.engine, c = E.controls.target, cam = E.camera.position;
    const H = fx.highAltitude ? 0 : Math.max(fx.cloudTopAt(t), fx.h + fx.fireballRadiusAt(t));
    const r5 = Math.max(fx.rangeForPsi(5), fx.fireballMax * 4, 350);
    const Rc = fx.capRadius * (1 + Math.max(0, t - 600) / 9000);
    const want = clamp(Math.max(r5 * 2.6, H * 2.5, Rc * 2.8), 900, 400000);
    const tgt = new THREE.Vector3(this.gx, fx.highAltitude ? 0 : Math.min(H * 0.45, Math.max(fx.h, H - fx.capRadius)), this.gz);
    const k = 1 - Math.exp(-dt * 0.9);
    const dir = cam.clone().sub(c);
    const d = dir.length();
    dir.normalize();
    // ease the view toward ~76° from vertical so the column is seen side-on
    const pol = Math.acos(clamp(dir.y, -1, 1)), wantPol = THREE.MathUtils.degToRad(76);
    const np = pol + (wantPol - pol) * k * 0.5;
    const az = Math.atan2(dir.x, dir.z);
    c.lerp(tgt, k);
    const nd = d + (want - d) * k;
    cam.set(c.x + nd * Math.sin(np) * Math.sin(az), c.y + nd * Math.cos(np), c.z + nd * Math.sin(np) * Math.cos(az));
  }

  // ------------------------------------------------------------------ probe
  probe(x: number, z: number) {
    this.probeMarker.visible = true;
    this.probeMarker.position.set(x, 0, z);
    const s = Math.max(10, this.engine.camera.position.distanceTo(this.engine.controls.target) * 0.012);
    this.probeMarker.scale.setScalar(s);
  }
  isWater(x: number, z: number) { return this.city ? sampleRaster(this.city.innerCPU, x, -z, 0) > 0.5 : false; }

  cameraPreset(k: string) {
    const sol = this.sol; const fx = sol ? sol.fx : this.effects();
    const c = new THREE.Vector3(this.gx, 0, this.gz);
    const r5 = Math.max(fx.rangeForPsi(5), 400);
    this.autoRotate = false;
    this.autoCam = false;
    if (k === 'auto') { this.autoCam = !!sol; if (!sol) this.cameraPreset('overview'); return; }
    if (k === 'overview') this.engine.flyTo(c.clone().setY(fx.cloudTop * 0.2), Math.max(r5 * 5, fx.cloudTop * 2.2, 2500), 60);
    else if (k === 'street') {
      const ang = Math.random() * Math.PI * 2;
      const d = clamp(fx.rangeForPsi(2) * 1.4, 800, 40000);
      const p = new THREE.Vector3(this.gx + Math.cos(ang) * d, 0, this.gz + Math.sin(ang) * d);
      this.engine.flyTo(p.clone().lerp(c, 0.04).setY(40), 60, 86, (Math.atan2(p.x - c.x, p.z - c.z) * 180) / Math.PI);
    } else if (k === 'skyline') this.engine.flyTo(c.clone().setY(fx.cloudTop * 0.35), Math.max(r5 * 3.2, fx.cloudTop * 1.6, 1800), 84);
    else if (k === 'top') this.engine.flyTo(c, Math.max(r5 * 6, 3000), 3);
    else if (k === 'regional') this.engine.flyTo(c, Math.max(fx.maxRadius() * 2.2, 120000), 40);
    else if (k === 'orbit') { this.autoRotate = true; this.engine.flyTo(c.clone().setY(fx.cloudTop * 0.25), Math.max(r5 * 3.5, fx.cloudTop * 1.8, 2000), 70); }
  }
}

function buildMilestones(sol: Solution, city: City): Milestone[] {
  const fx = sol.fx, M: Milestone[] = [];
  const imp = false;
  const add = (t: number, text: string, kind: Milestone['kind']) => { if (isFinite(t) && t > 0) M.push({ t, text, kind }); };
  const nuc = fx.nuclear || fx.spec.kind === 'cosmic';
  if (nuc) add(fx.tMaxThermal, 'Thermal pulse peaks — exposed skin burns, fires ignite', 'thermal');
  add(fx.fireballTime, `Fireball reaches maximum diameter: ${fmtDist(fx.fireballMax * 2, imp)}`, 'thermal');
  for (const p of [20, 5, 1]) { const r = fx.rangeForPsi(p); if (r > 0) add(fx.arrival(r), `Shock front passes the ${p} psi ring (${fmtDist(r, imp)})`, 'blast'); }
  if (sol.hitSorted.length) add(sol.hitSorted[0] + 0.2, 'Buildings begin to collapse', 'blast');
  if (sol.counts.destroyed > 20) add(sol.hitSorted[Math.floor(sol.hitSorted.length * 0.9)] + 3, `${sol.counts.destroyed.toLocaleString()} buildings destroyed`, 'blast');
  if (fx.craterR > 2) add(0.4 + fx.craterR / 120, `Crater excavated: ${fmtDist(fx.craterR * 2, imp)} across, ${fmtDist(fx.craterDepth, imp)} deep`, 'blast');
  if (!fx.highAltitude) add(fx.riseTau * 2.3, `Mushroom cloud reaches ${fmtDist(fx.cloudTop * 0.9, imp)}`, 'info');
  if (sol.fire.burnedArea > 1e5) {
    let tmin = Infinity; for (const v of sol.fire.tIgn) if (v < tmin) tmin = v;
    add(tmin, 'Fires ignited by the thermal pulse and broken gas lines', 'fire');
    if (sol.fire.firestorm) add(Math.max(1800, tmin + 1800), 'Firestorm: hurricane-force winds feed a single mass fire', 'fire');
    add(sol.fire.tPeak, `Fires at peak — ${(sol.fire.burnedArea / 1e6).toFixed(1)} km² burning or burned`, 'fire');
  }
  if (fx.localFalloutFrac > 0) {
    add(0.25 * 3600, 'Local fallout begins to rain out downwind', 'rad');
    add(7 * 3600, '7 hours: fallout dose rate down to 10%', 'rad');
    add(49 * 3600, '2 days: dose rate down to 1% (7:10 rule)', 'rad');
    add(14 * 86400, '2 weeks: most acute radiation deaths have occurred', 'rad');
  }
  if (fx.nuclear) add(1.6 * YEAR, 'Leukaemia excess begins among survivors', 'rad');
  add(0.4 * YEAR, 'Pioneer weeds and grasses sprout through the ash', 'eco');
  add(3 * YEAR, 'Shrubs and young trees colonise the blast zone', 'eco');
  if (fx.nuclear && fx.localFalloutFrac > 0) add(30.1 * YEAR, 'One Cs-137 half-life: residual contamination halved', 'rad');
  add(50 * YEAR, 'Abandoned streets disappear under woodland', 'eco');
  add(300 * YEAR, 'Mature forest closes over the ruins', 'eco');
  add(2000 * YEAR, 'Only buried foundations and glassy debris remain', 'eco');
  void city;
  return M.sort((a, b) => a.t - b.t);
}

function makeReticle(): THREE.Group {
  const g = new THREE.Group();
  const m = new THREE.MeshBasicMaterial({ color: 0xff6a2a, transparent: true, opacity: 0.9, depthWrite: false, fog: false });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.97, 1, 128), m);
  ring.rotation.x = -Math.PI / 2; ring.position.y = 2;
  const ring2 = new THREE.Mesh(new THREE.RingGeometry(0.02, 0.04, 48), m);
  ring2.rotation.x = -Math.PI / 2; ring2.position.y = 2;
  const cross = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 0.006), m); cross.rotation.x = -Math.PI / 2; cross.position.y = 2;
  const cross2 = cross.clone(); cross2.rotation.z = Math.PI / 2;
  g.add(ring, ring2, cross, cross2);
  g.renderOrder = 20;
  return g;
}
function makeProbe(): THREE.Group {
  const g = new THREE.Group();
  const m = new THREE.MeshBasicMaterial({ color: 0x55d6ff, depthWrite: false, transparent: true, opacity: 0.95, fog: false });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.8, 1, 48), m);
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.3;
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 8, 8), m); pole.position.y = 4;
  g.add(ring, pole);
  return g;
}
export { fmtTime };
