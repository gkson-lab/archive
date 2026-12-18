// GK Labs GROUND ZERO — weapons-effects physics.
// Blast: Kinney–Graham free-air overpressure with ground reflection, Mach-stem enhancement
// and height-of-burst range curves. Thermal: point-source fluence with atmospheric
// transmittance. Radiation: exponential-attenuation prompt dose with hydrodynamic enhancement.
// Fallout: multi-size-class plume deposition with Way–Wigner t^-1.2 decay.
// All empirical constants are drawn from open literature (Glasstone & Dolan 1977,
// Kinney & Graham 1985, OTA 1979, Brode 1968) and calibrated against published effect ranges.

export type WeaponKind = 'nuclear' | 'conventional' | 'thermobaric' | 'cosmic';

export interface DetonationSpec {
  yieldKt: number;
  kind: WeaponKind;
  fission: number;
  erw?: boolean;
  heightM: number;
}

export interface Environment {
  visibilityKm: number;
  windFromDeg: number;   // meteorological: direction the wind blows FROM, degrees clockwise from north
  windKmh: number;
  humidity: number;      // 0..1
  shelterPF: number;     // fallout protection factor of the population
  night: boolean;
  snow: boolean;
}

export const P0_PSI = 14.696;
const C0 = 340.3;
const G = 9.81;
const KT_CAL = 1e12;

export function kgRatio(Z: number): number {
  const a = Z / 4.5, b = Z / 0.048, c = Z / 0.32, d = Z / 1.35;
  return (808 * (1 + a * a)) / Math.sqrt((1 + b * b) * (1 + c * c) * (1 + d * d));
}
function zForRatio(r: number): number {
  let lo = Math.log(0.005), hi = Math.log(20000);
  for (let i = 0; i < 64; i++) {
    const m = (lo + hi) / 2;
    if (kgRatio(Math.exp(m)) > r) lo = m; else hi = m;
  }
  return Math.exp((lo + hi) / 2);
}
const reflect = (pPsi: number) => 2 + (6 * pPsi) / (pPsi + 7 * P0_PSI);

function interpLog(xs: number[], ys: number[], x: number): number {
  if (x <= xs[0]) return ys[0];
  const n = xs.length;
  if (x >= xs[n - 1]) return ys[n - 1];
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] > x) hi = m; else lo = m; }
  const t = (Math.log(x) - Math.log(xs[lo])) / (Math.log(xs[hi]) - Math.log(xs[lo]));
  return ys[lo] + t * (ys[hi] - ys[lo]);
}

// Height-of-burst curve shape tables, per kt^(1/3) of nuclear-equivalent blast energy.
const HOB_P = [0.1, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 1e5];
const HOB_K = [1.48, 1.45, 1.42, 1.38, 1.32, 1.25, 1.18, 1.08, 1.03, 1.0, 1.0, 1.0, 1.0];
const HOB_H = [1800, 900, 650, 480, 300, 200, 140, 90, 55, 30, 15, 8, 1];

export function normCdf(z: number): number {
  // Abramowitz–Stegun 7.1.26
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}
export const lognormP = (x: number, median: number, sigma: number) => (x <= 0 ? 0 : normCdf(Math.log(x / median) / sigma));

export interface RadiusEntry { key: string; label: string; r: number; color: string; desc: string; group: 'blast' | 'thermal' | 'radiation' | 'other' }

export class Effects {
  readonly spec: DetonationSpec;
  readonly env: Environment;
  readonly Y: number;            // kt
  readonly Wfa: number;          // free-air TNT-equivalent blast energy, kg
  readonly Wsurf: number;        // hemispherical (surface) equivalent, kg
  readonly scaleH: number;       // HOB scaling factor
  readonly h: number;            // burst height, m
  readonly nuclear: boolean;
  readonly fireballMax: number;  // m
  readonly fireballTime: number; // s, time to reach max radius
  readonly surfaceBurst: boolean;
  readonly fireballTouches: boolean;
  readonly thermalFrac: number;
  readonly craterR: number;
  readonly craterDepth: number;
  readonly cloudTop: number;     // m
  readonly cloudBase: number;    // m
  readonly capRadius: number;    // m
  readonly riseTau: number;      // s
  readonly localFalloutFrac: number;
  readonly tMaxThermal: number;  // s, time of thermal maximum
  readonly highAltitude: boolean;
  readonly empRadius: number;    // m

  // blast table: ground range (m) -> overpressure (psi)
  private bR: number[] = [];
  private bP: number[] = [];
  private pGZ = 0;
  // arrival table: slant range -> time
  private aS: number[] = [];
  private aT: number[] = [];

  constructor(spec: DetonationSpec, env: Environment) {
    this.spec = spec; this.env = env;
    this.Y = Math.max(1e-9, spec.yieldKt);
    this.nuclear = spec.kind === 'nuclear';
    this.h = Math.max(0, spec.heightM);
    const blastFrac = spec.kind === 'nuclear' ? 0.5 : spec.kind === 'cosmic' ? 0.55 : spec.kind === 'thermobaric' ? 1.25 : 1.0;
    this.Wfa = blastFrac * this.Y * 1e6;
    this.Wsurf = 1.8 * this.Wfa;
    this.scaleH = Math.cbrt(this.Wfa / 0.5e6);
    this.highAltitude = this.h > 30000;

    if (spec.kind === 'nuclear' || spec.kind === 'cosmic') {
      this.fireballMax = 66 * Math.pow(this.Y, 0.4);
    } else {
      this.fireballMax = (spec.kind === 'thermobaric' ? 2.4 : 1.45) * Math.cbrt(this.Y * 1e6);
    }
    this.surfaceBurst = this.h < this.fireballMax * 0.25;
    if (this.surfaceBurst) this.fireballMax *= 1.26;
    if (this.highAltitude) this.fireballMax *= 1 + (this.h - 30000) / 20000; // thin air: huge fireballs
    this.fireballTouches = this.h < this.fireballMax;
    this.fireballTime = this.nuclear || spec.kind === 'cosmic' ? 0.04 * Math.pow(this.Y, 0.44) * 2.2 : 0.02 * Math.cbrt(this.Y * 1e3);
    this.tMaxThermal = this.nuclear ? 0.0417 * Math.pow(this.Y, 0.44) : spec.kind === 'cosmic' ? 0.5 * Math.pow(this.Y, 0.3) : 0.01;

    // thermal partition
    if (this.nuclear) this.thermalFrac = this.highAltitude ? 0.45 : this.surfaceBurst ? 0.21 : 0.35;
    else if (spec.kind === 'cosmic') this.thermalFrac = this.surfaceBurst ? 0.15 : 0.3;
    else if (spec.kind === 'thermobaric') this.thermalFrac = 0.04;
    else this.thermalFrac = 0.01;

    // crater
    const cratF = Math.max(0, 1 - this.h / (0.5 * this.fireballMax));
    if (this.nuclear || spec.kind === 'cosmic') {
      this.craterR = 38 * Math.pow(this.Y, 0.294) * cratF * (spec.kind === 'cosmic' ? 2.2 : 1);
      this.craterDepth = this.craterR * 0.45;
    } else {
      this.craterR = 0.8 * Math.cbrt(this.Y * 1e6) * cratF;
      this.craterDepth = this.craterR * 0.4;
    }

    // mushroom cloud
    const yc = spec.kind === 'nuclear' || spec.kind === 'cosmic' ? this.Y : this.Y * 0.35;
    this.cloudTop = 1000 * (yc >= 1 ? 6 * Math.pow(yc, 0.21) : 6 * Math.pow(yc, 0.5));
    this.cloudBase = this.cloudTop * (yc > 1000 ? 0.62 : yc > 10 ? 0.55 : 0.45);
    this.capRadius = 1000 * (yc >= 1 ? 1.4 * Math.pow(yc, 0.33) : 1.4 * Math.pow(yc, 0.5)) * (yc > 2e4 ? 1.1 : 1);
    this.riseTau = 87 * Math.pow(Math.max(yc, 0.001) / 1000, 0.08);

    this.localFalloutFrac = this.nuclear && this.fireballTouches && !this.highAltitude ? 0.6 * Math.pow(1 - this.h / this.fireballMax, 1.5) : 0;
    this.empRadius = this.nuclear && this.highAltitude ? Math.sqrt(2 * 6371000 * this.h + this.h * this.h) : 0;

    this.buildBlast();
    this.buildArrival();
  }

  // ------------------------------------------------------------------ blast
  private buildBlast() {
    const levels: number[] = [];
    for (let i = 0; i <= 220; i++) levels.push(0.05 * Math.pow(10000 / 0.05, i / 220));
    const W13s = Math.cbrt(this.Wsurf), W13f = Math.cbrt(this.Wfa);
    const h = this.highAltitude ? Infinity : this.h;
    // reflected pressure at GZ for an airburst
    let pgz = Infinity;
    if (h > 0) { const pi = P0_PSI * kgRatio(h / W13f); pgz = pi * reflect(pi); }
    this.pGZ = h > 0 ? pgz : 1e4;
    const rs: number[] = [], ps: number[] = [];
    let lastR = Infinity;
    for (const P of levels) {
      if (P > 11000) break;
      const rSurf = zForRatio(P / P0_PSI) * W13s;
      const k = interpLog(HOB_P, HOB_K, P);
      const rOpt = rSurf * k;
      let hOpt = interpLog(HOB_P, HOB_H, P) * this.scaleH;
      // height above which this level never reaches the ground
      let lo = 0.1, hi = 1e7;
      for (let it = 0; it < 70; it++) {
        const m = Math.sqrt(lo * hi);
        const pi = P0_PSI * kgRatio(m / W13f);
        if (pi * reflect(pi) > P) lo = m; else hi = m;
      }
      const hMax = lo;
      if (hOpt * 1.3 > hMax) hOpt = hMax / 1.3;
      let r: number;
      if (h <= 0) r = rSurf;
      else if (h <= hOpt) r = rSurf + (rOpt - rSurf) * Math.sin((Math.PI / 2) * (h / hOpt));
      else if (h < hMax) { const u = (h - hOpt) / (hMax - hOpt); r = rOpt * Math.sqrt(Math.max(0, 1 - u * u)); }
      else r = 0;
      if (r <= 0) break;
      r = Math.min(r, lastR * 0.99999);
      lastR = r;
      rs.push(r); ps.push(P);
    }
    // table sorted by increasing range
    this.bR = rs.reverse(); this.bP = ps.reverse();
    if (!this.bR.length) { this.bR = [1, 2]; this.bP = [0, 0]; }
  }

  /** Peak overpressure (psi) at horizontal ground range r (m). */
  overpressure(r: number): number {
    const R = this.bR, P = this.bP;
    if (!R.length || this.highAltitude) return 0;
    if (r <= R[0]) return Math.min(this.pGZ, P[0] * Math.pow(R[0] / Math.max(r, 0.01), 2.2));
    const n = R.length;
    if (r >= R[n - 1]) return P[n - 1] * Math.pow(R[n - 1] / r, 1.15); // far-field acoustic decay
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (R[m] > r) hi = m; else lo = m; }
    const t = (Math.log(r) - Math.log(R[lo])) / (Math.log(R[hi]) - Math.log(R[lo]));
    return Math.exp(Math.log(P[lo]) + t * (Math.log(P[hi]) - Math.log(P[lo])));
  }
  /** Ground range at which a given overpressure (psi) occurs; 0 if never reached. */
  rangeForPsi(psi: number): number {
    const R = this.bR, P = this.bP;
    if (this.highAltitude || !R.length || psi > Math.max(P[0], this.overpressure(0))) return 0;
    if (psi >= P[0]) return R[0] * Math.pow(P[0] / psi, 1 / 2.2);
    const n = R.length;
    if (psi <= P[n - 1]) return R[n - 1] * Math.pow(P[n - 1] / psi, 1 / 1.15);
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (P[m] < psi) hi = m; else lo = m; }
    const t = (Math.log(psi) - Math.log(P[lo])) / (Math.log(P[hi]) - Math.log(P[lo]));
    return Math.exp(Math.log(R[lo]) + t * (Math.log(R[hi]) - Math.log(R[lo])));
  }
  dynamicPressure(psi: number): number { return (2.5 * psi * psi) / (7 * P0_PSI + psi); }
  /** Peak particle (wind) velocity behind the shock, m/s. */
  windSpeed(psi: number): number {
    const x = psi / P0_PSI;
    return ((5 * x) / 7) * C0 / Math.sqrt(1 + (6 * x) / 7);
  }
  shockSpeed(psi: number): number { return C0 * Math.sqrt(1 + (6 * psi) / (7 * P0_PSI)); }
  /** Positive-phase duration (s) at ground range r. */
  positivePhase(r: number): number {
    const s = Math.cbrt(this.Wfa / 0.5e6);
    const rs = r / (s * 1000);
    return s * (0.12 + 0.3 * (1 - Math.exp(-rs * 1.6)));
  }

  /** Damage-equivalent overpressure (psi) for a target of natural period Tn (s). A small charge's
   *  blast wave lasts milliseconds, so structures and bodies respond to its impulse rather than its
   *  peak: elastic single-degree-of-freedom response to a triangular pulse, normalised so that
   *  nuclear-length pulses (the basis of the casualty and damage curves) are unchanged. */
  damagePsi(r: number, Tn = 0.15): number {
    const a = (Math.PI / 2) * this.positivePhase(r) / Tn;
    return this.overpressure(r) * Math.min(1, a / Math.sqrt(1 + a * a) / 0.97);
  }

  private buildArrival() {
    const W13 = Math.cbrt(this.surfaceBurst ? this.Wsurf : this.Wfa);
    const s0 = 0.05 * W13;
    const S: number[] = [0], T: number[] = [0];
    let s = s0, t = s0 / (C0 * 20);
    S.push(s); T.push(t);
    const sMax = 3e6;
    while (s < sMax) {
      const ds = s * 0.02;
      const sm = s + ds / 2;
      const p = P0_PSI * kgRatio(sm / W13);
      t += ds / this.shockSpeed(p);
      s += ds; S.push(s); T.push(t);
    }
    this.aS = S; this.aT = T;
  }
  /** Shock arrival time (s) at a ground point at horizontal range r. */
  arrival(r: number): number {
    if (this.highAltitude) return Infinity;
    const s = Math.hypot(r, this.h);
    const S = this.aS, T = this.aT, n = S.length;
    if (s >= S[n - 1]) return T[n - 1] + (s - S[n - 1]) / C0;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (S[m] > s) hi = m; else lo = m; }
    const u = (s - S[lo]) / (S[hi] - S[lo]);
    return T[lo] + u * (T[hi] - T[lo]);
  }
  /** Radius of the shock front along the ground at time t (s). Inverse of arrival(). */
  shockRadiusAt(t: number): number {
    if (t <= 0 || this.highAltitude) return 0;
    const S = this.aS, T = this.aT, n = S.length;
    if (t >= T[n - 1]) return S[n - 1];
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] > t) hi = m; else lo = m; }
    const u = (t - T[lo]) / (T[hi] - T[lo]);
    const s = S[lo] + u * (S[hi] - S[lo]);
    return s > this.h ? Math.sqrt(s * s - this.h * this.h) : 0;
  }
  /** Radius of the spherical shock (slant) at time t. */
  shockSlantAt(t: number): number {
    if (t <= 0) return 0;
    const S = this.aS, T = this.aT, n = S.length;
    if (t >= T[n - 1]) return S[n - 1];
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] > t) hi = m; else lo = m; }
    return S[lo] + ((t - T[lo]) / (T[hi] - T[lo])) * (S[hi] - S[lo]);
  }

  // ---------------------------------------------------------------- thermal
  transmittance(dKm: number): number {
    const V = Math.max(0.5, this.env.visibilityKm);
    const b = 3.912 / V;
    const tau = (1 + b * dKm) * Math.exp(-b * dKm);
    return Math.min(1, tau * (this.env.snow ? 1.35 : 1));
  }
  /** Thermal fluence (cal/cm²) at ground range r. */
  thermal(r: number): number {
    if (this.thermalFrac <= 0) return 0;
    const d = Math.hypot(r, this.h) / 1000;
    const dd = Math.max(d, this.fireballMax / 1000);
    return (7.96 * this.thermalFrac * this.Y * this.transmittance(dd)) / (dd * dd);
  }
  /** Burn threshold (cal/cm²) for 1st/2nd/3rd degree burns, scaled for pulse length. */
  burnThreshold(deg: 1 | 2 | 3): number {
    const s = Math.pow(Math.max(this.Y, 0.01), 0.087);
    return (deg === 1 ? 2.0 : deg === 2 ? 3.8 : 5.7) * s;
  }
  ignitionThreshold(): number { return 9 * Math.pow(Math.max(this.Y, 0.01), 0.087); }
  rangeForThermal(cal: number): number {
    if (this.thermalFrac <= 0) return 0;
    let lo = 0, hi = 5e6;
    if (this.thermal(0) < cal) return 0;
    for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (this.thermal(m) > cal) lo = m; else hi = m; }
    return lo;
  }
  /** Normalised thermal power at time t (peak = 1). */
  thermalPulse(t: number): number {
    if (t < 0) return 0;
    const x = t / this.tMaxThermal;
    const first = this.nuclear ? Math.exp(-Math.pow((t - 0.0002) / 0.0002, 2)) * 0.6 : 0;
    return Math.max(first, (2 * x * x) / (1 + x * x * x * x));
  }

  // ------------------------------------------------------------- radiation
  /** Prompt (initial) radiation dose in Gy (≈100 rem) at ground range r, unshielded. */
  promptDose(r: number): number {
    if (!this.nuclear) return 0;
    const s = Math.max(Math.hypot(r, this.h), 50) / 1000;
    const lam = 0.33 + 0.025 * Math.log10(Math.max(this.Y, 1));
    const altF = this.highAltitude ? 0 : 1;
    return altF * 28.9 * this.Y * (this.spec.erw ? 10 : 1) * Math.exp(-s / lam) / (s * s);
  }
  rangeForDose(gy: number): number {
    if (!this.nuclear || this.promptDose(0) < gy) return 0;
    let lo = 0, hi = 2e5;
    for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (this.promptDose(m) > gy) lo = m; else hi = m; }
    return lo;
  }

  // --------------------------------------------------------------- fallout
  /** Wind vector (unit, in local x=east,y=north) the fallout travels toward. */
  windVec(): [number, number] {
    const a = ((this.env.windFromDeg + 180) * Math.PI) / 180; // direction blown TO
    return [Math.sin(a), Math.cos(a)];
  }
  private foClasses(): { T: number; w: number; s0: number }[] {
    const hf = Math.max(0.35, (this.cloudBase + this.cloudTop) / 2 / 15000);
    const T = [0.12, 0.3, 0.6, 1.1, 1.9, 3.2, 5.5, 9];
    const w = [0.2, 0.19, 0.17, 0.14, 0.11, 0.09, 0.06, 0.04];
    return T.map((t, k) => ({ T: t * hf, w: w[k], s0: this.capRadius * (0.25 + 0.6 * (k / 7)) }));
  }
  /** Unit-time reference dose rate (rad/h at H+1) at local offset (east, north) from GZ. */
  falloutH1(ex: number, ny: number): number {
    if (this.localFalloutFrac <= 0) return 0;
    const [wx, wy] = this.windVec();
    const down = ex * wx + ny * wy, cross = -ex * wy + ny * wx;
    const u = Math.max(2, this.env.windKmh) / 3.6; // m/s
    const total = 7511e6 * this.Y * this.spec.fission * this.localFalloutFrac; // rad/h * m^2
    let sum = 0;
    for (const c of this.foClasses()) {
      const xc = u * c.T * 3600;
      const sx = Math.hypot(c.s0, 0.2 * xc), sy = Math.hypot(c.s0 * 0.8, 0.12 * xc);
      const dx = down - xc, dy = cross;
      sum += (c.w / (2 * Math.PI * sx * sy)) * Math.exp(-0.5 * ((dx * dx) / (sx * sx) + (dy * dy) / (sy * sy)));
    }
    return total * sum;
  }
  /** Fallout arrival time (h) at local offset. */
  falloutArrival(ex: number, ny: number): number {
    const [wx, wy] = this.windVec();
    const down = Math.max(0, ex * wx + ny * wy);
    const u = Math.max(2, this.env.windKmh);
    return Math.max(0.2, (down / 1000) / u * 0.9 + 0.15 + (this.cloudTop / 30000) * 0.3);
  }
  /** Dose (rad) accumulated from arrival to time T (h) for given H+1 rate. */
  static falloutDose(h1: number, tArr: number, T: number): number {
    if (T <= tArr) return 0;
    return 5 * h1 * (Math.pow(tArr, -0.2) - Math.pow(T, -0.2));
  }
  /** Dose rate (rad/h) at time t (h) for H+1 reference rate, with long-lived Cs-137 tail. */
  static falloutRate(h1: number, t: number): number {
    if (t <= 0) return 0;
    const tc = 4000;
    if (t < tc) return h1 * Math.pow(t, -1.2);
    return h1 * Math.pow(tc, -1.2) * Math.pow(0.5, (t - tc) / (30.1 * 8766));
  }

  // ---------------------------------------------------------------- cloud
  cloudTopAt(t: number): number { return this.cloudTop * (1 - Math.exp(-t / this.riseTau)); }
  fireballRadiusAt(t: number): number {
    if (t <= 0) return 0;
    return this.fireballMax * Math.min(1, Math.pow(t / this.fireballTime, 0.4));
  }

  // --------------------------------------------------------------- summary
  radii(): RadiusEntry[] {
    const out: RadiusEntry[] = [];
    const add = (key: string, label: string, r: number, color: string, desc: string, group: RadiusEntry['group']) => { if (r > 0.5) out.push({ key, label, r, color, desc, group }); };
    add('fireball', 'Fireball', this.h < this.fireballMax ? Math.sqrt(Math.max(0, this.fireballMax ** 2 - this.h ** 2)) : 0, '#fff3a0', 'Everything inside is vaporised. Temperatures exceed those at the surface of the Sun.', 'other');
    add('crater', 'Crater', this.craterR, '#8a6a4a', 'Ground is excavated; the lip is piled with intensely radioactive debris.', 'other');
    add('p200', '200 psi', this.rangeForPsi(200), '#ff2a2a', 'Heavily reinforced concrete buildings are destroyed. Fatalities approach 100%.', 'blast');
    add('p20', '20 psi heavy blast', this.rangeForPsi(20), '#ff4d1f', 'Reinforced concrete buildings severely damaged or demolished; fatalities near 100%.', 'blast');
    add('rad5', '5 Gy prompt radiation', this.rangeForDose(5), '#5cff6b', 'Without medical treatment, ~50–90% die from acute radiation syndrome within weeks.', 'radiation');
    add('p5', '5 psi moderate blast', this.rangeForPsi(5), '#ff8a1f', 'Most residential buildings collapse. Injuries are universal, fatalities widespread.', 'blast');
    add('th3', '3rd-degree burns', this.rangeForThermal(this.burnThreshold(3)), '#ffd23f', 'Full-thickness burns to exposed skin; often fatal without specialist care.', 'thermal');
    add('ign', 'Fire ignition', this.rangeForThermal(this.ignitionThreshold()), '#ff6a00', 'Dry fuels — paper, curtains, leaves — ignite; urban fires spread from here inward.', 'thermal');
    add('p3', '3 psi', this.rangeForPsi(3), '#ffa94d', 'Wood-frame houses destroyed; serious injuries common; walls of masonry buildings fail.', 'blast');
    add('th2', '2nd-degree burns', this.rangeForThermal(this.burnThreshold(2)), '#ffe680', 'Blistering burns, scarring likely; incapacitating over large areas of the body.', 'thermal');
    add('p1', '1 psi light blast', this.rangeForPsi(1), '#ffd0a0', 'Windows shatter across the region; flying glass causes widespread injuries.', 'blast');
    add('th1', '1st-degree burns', this.rangeForThermal(this.burnThreshold(1)), '#fff4c8', 'Painful sunburn-like injury to exposed skin.', 'thermal');
    add('emp', 'EMP / line of sight', this.empRadius, '#7ad7ff', 'High-altitude electromagnetic pulse: unprotected electronics and power grids fail.', 'other');
    return out;
  }
  /** Largest radius that matters for rendering and casualties. */
  maxRadius(): number {
    const r = Math.max(this.rangeForPsi(0.5), this.rangeForThermal(this.burnThreshold(1)), this.fireballMax * 2, this.rangeForDose(1));
    return Math.min(r, 3e6);
  }
  /** Burst height that maximises the ground range of a given overpressure. */
  static optimalHeight(yieldKt: number, kind: WeaponKind, psi = 5): number {
    const bf = kind === 'nuclear' ? 0.5 : kind === 'cosmic' ? 0.55 : kind === 'thermobaric' ? 1.25 : 1.0;
    return interpLog(HOB_P, HOB_H, psi) * Math.cbrt((bf * yieldKt * 1e6) / 0.5e6);
  }
  flashBlindRange(): number { const s = Math.pow(this.Y / 1000, 0.4); return (this.env.night ? 85 : 21) * s * 1000 * (this.nuclear || this.spec.kind === 'cosmic' ? 1 : 0.02); }
  retinalBurnRange(): number { return 64 * Math.pow(this.Y / 1000, 0.4) * 1000 * (this.nuclear || this.spec.kind === 'cosmic' ? 1 : 0.01); }
}

// --------------------------------------------------------------- casualties
export interface HumanFactors { day: boolean; promptPF: number; falloutPF: number }

/** Casualty probabilities for a resident at range r (population-averaged sheltering). */
export function casualtyAt(fx: Effects, r: number, foDoseRad: number, f: HumanFactors) {
  const psi = fx.damagePsi(r, 0.15), psiG = fx.damagePsi(r, 0.02);
  const q = fx.thermal(r);
  const dose = fx.promptDose(r) / f.promptPF;
  const inFireball = fx.fireballTouches && Math.hypot(r, fx.h) < fx.fireballMax * 0.95;
  const exposure = f.day ? 0.28 : 0.06;
  const pBlastD = lognormP(psi, 7.5, 0.55);
  const pBlastI = lognormP(psiG, 2.2, 0.6);
  const q3 = fx.burnThreshold(3), q2 = fx.burnThreshold(2);
  const pThD = exposure * lognormP(q, q3 * 1.35, 0.35);
  const pThI = exposure * lognormP(q, q2, 0.35);
  const pRadD = lognormP(dose, 4.5, 0.32);
  const pRadI = lognormP(dose, 1.0, 0.45);
  const foD = foDoseRad / 100 / f.falloutPF;
  const pFoD = lognormP(foD, 4.5, 0.32);
  const pFoI = lognormP(foD, 1.0, 0.45);
  if (inFireball) return { dead: 1, injured: 0, blast: 1, thermal: 0, rad: 0, fallout: 0 };
  const alive = (1 - pBlastD) * (1 - pThD) * (1 - pRadD) * (1 - pFoD);
  const dead = 1 - alive;
  const unhurt = (1 - pBlastI) * (1 - pThI) * (1 - pRadI) * (1 - pFoI);
  const injured = Math.max(0, alive - unhurt * alive) ;
  // attribute deaths proportionally
  const tot = pBlastD + pThD + pRadD + pFoD || 1;
  return { dead, injured, blast: (dead * pBlastD) / tot, thermal: (dead * pThD) / tot, rad: (dead * pRadD) / tot, fallout: (dead * pFoD) / tot };
}

export function fmtDist(m: number, imperial: boolean): string {
  if (imperial) {
    const mi = m / 1609.344;
    if (mi < 0.1) return `${Math.round(m * 3.28084)} ft`;
    return mi < 10 ? `${mi.toFixed(2)} mi` : `${mi.toFixed(1)} mi`;
  }
  if (m < 1000) return `${Math.round(m)} m`;
  return m < 10000 ? `${(m / 1000).toFixed(2)} km` : `${(m / 1000).toFixed(1)} km`;
}
export function fmtArea(m2: number, imperial: boolean): string {
  if (imperial) { const mi2 = m2 / 2.59e6; return mi2 < 10 ? `${mi2.toFixed(2)} mi²` : `${Math.round(mi2).toLocaleString()} mi²`; }
  const km2 = m2 / 1e6; return km2 < 10 ? `${km2.toFixed(2)} km²` : `${Math.round(km2).toLocaleString()} km²`;
}
export function fmtYield(kt: number): string {
  if (kt >= 1e6) return `${+(kt / 1e6).toPrecision(3)} Gt`;
  if (kt >= 1000) return `${+(kt / 1000).toPrecision(3)} Mt`;
  if (kt >= 1) return `${+kt.toPrecision(3)} kt`;
  if (kt >= 0.001) return `${+(kt * 1000).toPrecision(3)} t`;
  return `${+(kt * 1e6).toPrecision(3)} kg`;
}
export function fmtNum(n: number): string {
  if (n >= 1e9) return (n / 1e9).toFixed(2) + ' B';
  if (n >= 1e6) return (n / 1e6).toFixed(2) + ' M';
  if (n >= 1e4) return Math.round(n / 1000).toLocaleString() + 'k';
  return Math.round(n).toLocaleString();
}
export function fmtTime(s: number): string {
  if (s < 0) return 'T−' + fmtTime(-s).slice(2);
  if (s < 1) return `T+${(s * 1000).toFixed(s < 0.01 ? 2 : 0)} ms`;
  if (s < 60) return `T+${s.toFixed(s < 10 ? 2 : 1)} s`;
  const yr = 365.25 * 86400;
  if (s < 3600) { const m = Math.floor(s / 60); return `T+${m}m ${Math.floor(s % 60).toString().padStart(2, '0')}s`; }
  if (s < 86400 * 2) { const h = Math.floor(s / 3600); return `T+${h}h ${Math.floor((s % 3600) / 60).toString().padStart(2, '0')}m`; }
  if (s < yr) return `T+${(s / 86400).toFixed(s < 86400 * 30 ? 1 : 0)} days`;
  const y = s / yr;
  return `T+${y < 10 ? y.toFixed(1) : Math.round(y).toLocaleString()} years`;
}
export { G };
