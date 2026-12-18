// The detonation "solve" phase. Every physical process is integrated up-front into
// deterministic time-functions (arrival times, collapse kinematics, debris trajectories,
// fire-front arrival via minimum-travel-time propagation, fallout deposition, casualty
// time-histograms). Rendering then evaluates the whole scene as a pure function of time,
// so the timeline can be scrubbed instantly in either direction.
import { Effects, casualtyAt, lognormP } from '../physics/effects';
import { City, BT, COLLAPSE_P50, INNER, OUTER, sampleRaster } from './city';
import { mulberry32, hash2, clamp, gauss } from '../core/util';

export interface Quality { debris: number; dust: number; smoke: number }

export interface DebrisSet { n: number; a0: Float32Array; a1: Float32Array; a2: Float32Array; a3: Float32Array }
export interface DustSet { n: number; a0: Float32Array; a1: Float32Array; a2: Float32Array }
export interface SmokeSet { n: number; a0: Float32Array; a1: Float32Array }
export interface FireGrid { res: number; half: number; tIgn: Float32Array; burn: Float32Array; fuel: Float32Array; firestorm: boolean; burnedArea: number; tPeak: number }
export interface FalloutGrid { res: number; half: number; h1: Float32Array; arr: Float32Array }
export interface CasualtyResult {
  deaths: number; injuries: number; exposed: number;
  blast: number; thermal: number; rad: number; fire: number; fallout: number; regionalFallout: number;
  bins: Float32Array; injBins: Float32Array; binT: Float32Array;
  withinPsi: { psi: number; pop: number }[];
  cancer: number;
}

export interface Solution {
  fx: Effects; gx: number; gz: number;
  bDmg: Float32Array; bFall: Float32Array; bFire: Float32Array; bMisc: Float32Array;
  counts: { destroyed: number; severe: number; moderate: number; light: number; burned: number; total: number };
  hitSorted: Float32Array; // sorted shock-arrival times of destroyed buildings
  debris: DebrisSet; dust: DustSet; smoke: SmokeSet;
  tree: Float32Array;
  fire: FireGrid; fallout: FalloutGrid; falloutOuter: FalloutGrid;
  cas: CasualtyResult;
  day: boolean;
  rebuild: boolean;
}

const g = 9.81;

function landTime(y0: number, vy: number, k: number, yRest: number): number {
  // y(t) = y0 + ((vy + g/k)/k)(1 - e^{-kt}) - (g/k) t ; solve y(t) = yRest
  const A = (vy + g / k) / k, Bc = g / k;
  let t = Math.max(0.05, (vy + Math.sqrt(Math.max(0, vy * vy + 2 * g * Math.max(0, y0 - yRest)))) / g);
  for (let i = 0; i < 30; i++) {
    const e = Math.exp(-k * t);
    const f = y0 + A * (1 - e) - Bc * t - yRest;
    const df = A * k * e - Bc;
    if (Math.abs(df) < 1e-9) break;
    const nt = t - f / df;
    if (!isFinite(nt)) break;
    if (Math.abs(nt - t) < 1e-4) { t = nt; break; }
    t = Math.max(0.01, nt);
  }
  return t;
}

export function solve(city: City, fx: Effects, gx: number, gz: number, q: Quality, day: boolean, rebuild: boolean, onProgress?: (s: string) => void): Solution {
  const B = city.buildings, N = B.n;
  const rng = mulberry32(1234567 + Math.floor(gx * 7 + gz * 13));
  const bDmg = new Float32Array(N * 4), bFall = new Float32Array(N * 4), bFire = new Float32Array(N * 4), bMisc = new Float32Array(N * 4);
  const counts = { destroyed: 0, severe: 0, moderate: 0, light: 0, burned: 0, total: N };
  const P = new Float32Array(N), TH = new Float32Array(N);
  const fbR = fx.fireballTouches ? Math.sqrt(Math.max(0, fx.fireballMax ** 2 - fx.h ** 2)) * 0.92 : 0;
  const qIgn = fx.ignitionThreshold();
  const hitList: number[] = [];
  const windU = fx.windVec();

  onProgress?.('Propagating shock front through structures…');
  for (let i = 0; i < N; i++) {
    const dx = B.x[i] - gx, dz = B.z[i] - gz;
    const r = Math.hypot(dx, dz);
    const p = fx.overpressure(r);
    const tHit = fx.arrival(r);
    P[i] = p; TH[i] = tHit;
    const seed = hash2(i, 77);
    const type = B.type[i];
    const strength = COLLAPSE_P50[type] * Math.exp(0.33 * gauss(() => hash2(i, 3) || 0.5));
    const pe = fx.damagePsi(r, 0.15);
    const ratio = pe / strength;
    let dmg = ratio >= 1 ? 1 : ratio >= 0.6 ? 0.75 : ratio >= 0.33 ? 0.5 : ratio >= 0.12 ? 0.25 : 0;
    let mode = 0;
    const H = B.h[i];
    const dirA = Math.atan2(dz, dx);
    if (r < fbR) { dmg = 1; mode = 5; }
    else if (dmg >= 1) {
      if (pe > 70 || ratio > 7) mode = 3;
      else if (H > 45 && (type === BT.STEEL || type === BT.RC_HIGH || type === BT.MAST) && seed < 0.38) mode = 2;
      else mode = 1;
    } else if (dmg >= 0.75) mode = 4;
    let t0 = tHit + 0.05 + hash2(i, 5) * 0.6;
    if (mode === 5) t0 = Math.min(tHit, fx.fireballTime);
    let fA = dirA + (hash2(i, 9) - 0.5) * 0.7, f1 = 0, f2 = 0, f3 = t0;
    const rubbleH = clamp(H * 0.12, 1.2, 14);
    if (mode === 1 || mode === 4) {
      const a = g * (0.35 + 0.35 * hash2(i, 11));
      const topLoss = mode === 4 ? H * (0.3 + 0.35 * hash2(i, 13)) : H - rubbleH;
      f1 = a; f2 = topLoss; f3 = t0 + Math.sqrt((2 * topLoss) / a);
    } else if (mode === 2) {
      const qPa = fx.dynamicPressure(p) * 6894.76;
      const D = Math.max(8, (B.w[i] + B.d[i]) / 2);
      const om0 = (3 * 1.3 * qPa * fx.positivePhase(r)) / (4 * 260 * D * H);
      const om = Math.sqrt((3 * g) / (2 * H));
      const th0 = 0.03;
      const tau = Math.log(Math.PI / (th0 + om0 / om)) / om;
      f1 = om0; f2 = om; f3 = t0 + Math.max(0.5, tau);
    } else if (mode === 3) { f3 = tHit; }
    bDmg[i * 4] = tHit; bDmg[i * 4 + 1] = dmg; bDmg[i * 4 + 2] = mode; bDmg[i * 4 + 3] = seed;
    bFall[i * 4] = fA; bFall[i * 4 + 1] = f1; bFall[i * 4 + 2] = f2; bFall[i * 4 + 3] = f3;
    // thermal scorch of facades facing the burst
    const Q = fx.thermal(r);
    TH[i] = Q;
    bFire[i * 4] = 1e9; bFire[i * 4 + 1] = 0;
    bFire[i * 4 + 2] = clamp(Q / (qIgn * 2.5), 0, 1);
    // long-term lifespan (years) once abandoned
    const life = [40, 160, 120, 130, 150, 60, 12, 4000, 90][type] * Math.exp(0.45 * gauss(() => hash2(i, 17) || 0.5));
    bFire[i * 4 + 3] = mode ? 0 : life * (1 - dmg * 0.7);
    bMisc[i * 4] = dmg >= 0.5 ? 2.5 + 14 * clamp(p / 20, 0, 1) + 8 * hash2(i, 19) : dmg > 0 ? 0.3 + hash2(i, 21) : 0;
    bMisc[i * 4 + 1] = rubbleH;
    bMisc[i * 4 + 2] = dmg < 1 && p > 0.3 ? clamp(p / strength, 0, 1) * Math.min(1, H / 60) : 0;
    bMisc[i * 4 + 3] = mode === 2 ? 0.03 : 0;
    if (dmg >= 1) { counts.destroyed++; hitList.push(tHit); }
    else if (dmg >= 0.75) counts.severe++;
    else if (dmg >= 0.5) counts.moderate++;
    else if (dmg > 0) counts.light++;
  }
  hitList.sort((a, b) => a - b);

  // ---------------------------------------------------------------- fires
  onProgress?.('Igniting fuels and propagating fire fronts…');
  const fire = solveFire(city, fx, gx, gz, P, TH, rng);
  // buildings take the fire time of their cell
  const fs = fire.res / (2 * fire.half);
  for (let i = 0; i < N; i++) {
    const ci = Math.floor((B.x[i] - gx + fire.half) * fs), cj = Math.floor((B.z[i] - gz + fire.half) * fs);
    if (ci < 0 || cj < 0 || ci >= fire.res || cj >= fire.res) continue;
    const k = cj * fire.res + ci;
    const t = fire.tIgn[k];
    if (t < 1e8 && bDmg[i * 4 + 2] !== 5) {
      const type = B.type[i];
      if (type === BT.MONUMENT) continue;
      const delay = hash2(i, 23) * 900;
      bFire[i * 4] = t + delay;
      bFire[i * 4 + 1] = fire.burn[k] * (0.6 + 0.6 * hash2(i, 29));
      counts.burned++;
      if (bFire[i * 4 + 3] > 0) bFire[i * 4 + 3] *= 0.5;
    }
  }

  // ---------------------------------------------------------------- debris
  onProgress?.('Integrating debris trajectories…');
  const debris = genDebris(city, fx, gx, gz, bDmg, bFall, bMisc, P, q.debris, windU);
  onProgress?.('Lofting dust…');
  const dust = genDust(city, fx, gx, gz, bDmg, bFall, P, q.dust, rng);
  const smoke = genSmoke(fire, gx, gz, q.smoke, rng);
  const tree = solveTrees(city, fx, gx, gz, fire);

  onProgress?.('Computing fallout deposition…');
  const fallout = makeFallout(fx, gx, gz, INNER, 256);
  const falloutOuter = makeFallout(fx, gx, gz, OUTER, 256);

  onProgress?.('Estimating casualties…');
  const cas = casualties(city, fx, gx, gz, fire, day);

  return { fx, gx, gz, bDmg, bFall, bFire, bMisc, counts, hitSorted: Float32Array.from(hitList), debris, dust, smoke, tree, fire, fallout, falloutOuter, cas, day, rebuild };
}

function solveFire(city: City, fx: Effects, gx: number, gz: number, P: Float32Array, Q: Float32Array, rng: () => number): FireGrid {
  const B = city.buildings;
  const rIgn = Math.max(fx.rangeForThermal(fx.ignitionThreshold() * 0.5), fx.rangeForPsi(3));
  const half = clamp(rIgn * 1.5, 2500, 45000);
  const res = 288;
  const cell = (2 * half) / res, cellA = cell * cell;
  const fuel = new Float32Array(res * res);
  const FF = [1.6, 0.9, 0.55, 0.5, 0.45, 1.0, 2.2, 0, 0.3];
  for (let i = 0; i < B.n; i++) {
    const ci = Math.floor((B.x[i] - gx + half) / cell), cj = Math.floor((B.z[i] - gz + half) / cell);
    if (ci < 0 || cj < 0 || ci >= res || cj >= res) continue;
    fuel[cj * res + ci] += (B.w[i] * B.d[i] * Math.min(B.h[i], 40) / 25) * FF[B.type[i]] / cellA;
  }
  const T = city.trees;
  for (let i = 0; i < T.n; i++) {
    const ci = Math.floor((T.x[i] - gx + half) / cell), cj = Math.floor((T.z[i] - gz + half) / cell);
    if (ci < 0 || cj < 0 || ci >= res || cj >= res) continue;
    fuel[cj * res + ci] += 0.015 * (T.kind[i] === 3 ? 0.4 : 1);
  }
  const water = new Uint8Array(res * res);
  for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) {
    const x = gx - half + (i + 0.5) * cell, z = gz - half + (j + 0.5) * cell;
    const k = j * res + i;
    const w = sampleRaster(city.innerCPU, x, -z, 0);
    const u = sampleRaster(city.innerCPU, x, -z, 1);
    if (w > 0.5) { water[k] = 1; fuel[k] = 0; continue; }
    fuel[k] = clamp(fuel[k] * 1.4 + u * 0.12 + (city.def.biome === 'desert' ? 0 : 0.05), 0, 1);
  }
  const tIgn = new Float32Array(res * res).fill(1e9);
  const orig = new Float32Array(res * res).fill(1e9);
  const burn = new Float32Array(res * res);
  // ignition
  const qIgn = fx.ignitionThreshold();
  const heap = new MinHeap();
  const tTh = fx.tMaxThermal * 3;
  let earlyArea = 0, fuelSum = 0, fuelN = 0;
  for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) {
    const k = j * res + i;
    if (water[k] || fuel[k] < 0.04) continue;
    const x = gx - half + (i + 0.5) * cell, z = gz - half + (j + 0.5) * cell;
    const r = Math.hypot(x - gx, z - gz);
    const q = fx.thermal(r), p = fx.overpressure(r);
    const pTh = lognormP(q, qIgn, 0.5) * (0.25 + 0.75 * fuel[k]) * 0.92;
    let t = 1e9;
    if (hash2(i, j, 31) < pTh) t = tTh * (1 + hash2(i, j, 37));
    else if (fx.nuclear || fx.spec.kind === 'cosmic') {
      // secondary ignitions: ruptured gas lines, overturned stoves, electrical shorts
      if (p > 2 && p < 60 && hash2(i, j, 41) < 0.07 * fuel[k] * (p > 5 ? 1 : 0.5)) t = fx.arrival(r) + 60 + hash2(i, j, 43) * 1700;
    } else if (r < Math.max(fx.fireballMax * 5, 40) && hash2(i, j, 41) < 0.35 * fuel[k]) t = fx.arrival(r) + 20 + hash2(i, j, 43) * 600;
    if (t < 1e9) { tIgn[k] = t; orig[k] = t; heap.push(t, k); if (t < 1800) earlyArea += cellA; fuelSum += fuel[k]; fuelN++; }
  }
  // Fires only merge into a spreading conflagration when many ignite at once; scattered
  // building fires burn out or are contained within a block or two.
  const ignArea = fuelN * cellA;
  const mass = clamp((ignArea - 2e5) / 3e6, 0, 1);
  const window = 1200 + mass * 47 * 3600;
  const firestorm = earlyArea > 6e6 && fuelSum / Math.max(1, fuelN) > 0.25 && fx.nuclear;
  const [wx, wy] = fx.windVec();
  const wind = fx.env.windKmh;
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  const done = new Uint8Array(res * res);
  const MAXT = 48 * 3600;
  while (heap.size) {
    const [t, k] = heap.pop();
    if (done[k]) continue;
    done[k] = 1;
    if (t > MAXT) break;
    const i = k % res, j = (k / res) | 0;
    for (const [di, dj] of dirs) {
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= res || nj >= res) continue;
      const nk = nj * res + ni;
      if (done[nk] || water[nk] || fuel[nk] < 0.05) continue;
      const len = Math.hypot(di, dj) * cell;
      // direction in local (east, north): +i east, +j south
      const ex = di / Math.hypot(di, dj), ny = -dj / Math.hypot(di, dj);
      const c = ex * wx + ny * wy;
      let wf = c > 0 ? 1 + 1.6 * c * (wind / 20) : 1 / (1 + 0.9 * -c * (wind / 20));
      if (firestorm) wf = 0.55 + 0.45 * wf;
      const ros = 0.075 * (0.25 + (fuel[k] + fuel[nk]) / 2) * wf * (0.35 + 0.65 * mass); // m/s
      const nt = t + len / ros + 120 * hash2(ni, nj, 47);
      if (nt - orig[k] > window) continue;
      if (nt < tIgn[nk]) { tIgn[nk] = nt; orig[nk] = orig[k]; heap.push(nt, nk); }
    }
  }
  let burned = 0, tPeak = 0, tsum = 0, tn = 0;
  for (let k = 0; k < res * res; k++) {
    if (tIgn[k] < MAXT) {
      burn[k] = (1.2 + 3.8 * fuel[k]) * 3600 * (firestorm ? 0.65 : 1);
      burned += cellA;
      tsum += tIgn[k] + burn[k] / 2; tn++;
    } else tIgn[k] = 1e9;
  }
  tPeak = tn ? tsum / tn : 0;
  void rng;
  return { res, half, tIgn, burn, fuel, firestorm, burnedArea: burned, tPeak };
}

class MinHeap {
  private t: number[] = []; private k: number[] = [];
  get size() { return this.t.length; }
  push(t: number, k: number) {
    const T = this.t, K = this.k; T.push(t); K.push(k);
    let i = T.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (T[p] <= T[i]) break; [T[p], T[i]] = [T[i], T[p]]; [K[p], K[i]] = [K[i], K[p]]; i = p; }
  }
  pop(): [number, number] {
    const T = this.t, K = this.k;
    const rt = T[0], rk = K[0];
    const lt = T.pop()!, lk = K.pop()!;
    if (T.length) {
      T[0] = lt; K[0] = lk;
      let i = 0; const n = T.length;
      for (;;) {
        const l = 2 * i + 1, r = l + 1; let m = i;
        if (l < n && T[l] < T[m]) m = l;
        if (r < n && T[r] < T[m]) m = r;
        if (m === i) break;
        [T[m], T[i]] = [T[i], T[m]]; [K[m], K[i]] = [K[i], K[m]]; i = m;
      }
    }
    return [rt, rk];
  }
}

function genDebris(city: City, fx: Effects, gx: number, gz: number, bDmg: Float32Array, bFall: Float32Array, bMisc: Float32Array, P: Float32Array, budget: number, wind: [number, number]): DebrisSet {
  const B = city.buildings;
  const cand: number[] = []; const wts: number[] = [];
  let wsum = 0;
  for (let i = 0; i < B.n; i++) {
    const mode = bDmg[i * 4 + 2];
    if (mode === 0 || mode === 5) continue;
    const vol = B.w[i] * B.d[i] * B.h[i] * (mode === 4 ? 0.4 : 1);
    const w = Math.pow(vol, 0.55);
    cand.push(i); wts.push(w); wsum += w;
  }
  const scale = Math.min(1, budget / Math.max(1, wsum * 0.5)) * 0.5;
  const counts = wts.map((w) => clamp(Math.round(w * scale * 2), 2, 90));
  let total = counts.reduce((a, b) => a + b, 0);
  if (total > budget) { const f = budget / total; for (let k = 0; k < counts.length; k++) counts[k] = Math.max(1, Math.floor(counts[k] * f)); total = counts.reduce((a, b) => a + b, 0); }
  const n = Math.min(total, budget);
  const a0 = new Float32Array(n * 4), a1 = new Float32Array(n * 4), a2 = new Float32Array(n * 4), a3 = new Float32Array(n * 4);
  let o = 0;
  for (let c = 0; c < cand.length && o < n; c++) {
    const i = cand[c];
    const mode = bDmg[i * 4 + 2];
    const tHit = bDmg[i * 4];
    const H = B.h[i], W = B.w[i], D = B.d[i], rot = B.rot[i];
    const cr = Math.cos(rot), sr = Math.sin(rot);
    const dx = B.x[i] - gx, dz = B.z[i] - gz, rr = Math.max(1, Math.hypot(dx, dz));
    const ux = dx / rr, uz = dz / rr;
    const uw = fx.windSpeed(P[i]);
    const vol = W * D * H;
    const sizeBase = clamp(Math.cbrt(vol) * 0.1, 0.8, 9);
    const a = bFall[i * 4 + 1], loss = bFall[i * 4 + 2], tEnd = bFall[i * 4 + 3];
    const rubbleH = bMisc[i * 4 + 1];
    for (let k = 0; k < counts[c] && o < n; k++, o++) {
      const hs = (s: number) => hash2(i * 131 + k, s);
      const s = sizeBase * Math.exp(0.5 * gauss(() => hs(1) || 0.5));
      const sx = clamp(s * (0.6 + hs(2) * 0.9), 0.3, 14), sy = clamp(s * (0.4 + hs(3) * 0.6), 0.2, 8), sz = clamp(s * (0.6 + hs(4) * 0.9), 0.3, 14);
      // local position inside the building
      const lu = (hs(5) - 0.5) * W, lv = (hs(6) - 0.5) * D;
      let px = B.x[i] + lu * cr - lv * sr, pz = B.z[i] + lu * sr + lv * cr;
      let py: number, t0: number, vx: number, vy: number, vz: number;
      const ox = px - B.x[i], oz = pz - B.z[i], ol = Math.max(0.5, Math.hypot(ox, oz));
      if (mode === 1 || mode === 4) {
        const yTop = H, yBot = mode === 4 ? H - loss : rubbleH;
        py = yBot + hs(7) * (yTop - yBot);
        t0 = bFall[i * 4 + 3] - Math.sqrt((2 * Math.max(0, py - yBot)) / Math.max(1, a)) + 0.0;
        t0 = Math.max(tHit, Math.min(tEnd, tHit + 0.1 + Math.sqrt((2 * (yTop - py)) / Math.max(1, a))));
        const out = 3 + hs(8) * 9;
        vx = (ox / ol) * out + ux * 3 * hs(9); vz = (oz / ol) * out + uz * 3 * hs(9);
        vy = -Math.sqrt(2 * Math.max(1, a) * Math.max(0, yTop - py)) * 0.5 + hs(10) * 3;
      } else if (mode === 2) {
        // toppled tower shatters on impact along its fall line
        const fA = bFall[i * 4];
        const fx_ = Math.cos(fA), fz_ = Math.sin(fA);
        const along = hs(7) * H;
        const lat = (hs(8) - 0.5) * W;
        px = B.x[i] + fx_ * (along + W * 0.5) - fz_ * lat;
        pz = B.z[i] + fz_ * (along + W * 0.5) + fx_ * lat;
        py = W * 0.3 + hs(9) * W * 0.4;
        t0 = tEnd + (along / H) * 0.6;
        const fwd = bFall[i * 4 + 2] * along * 0.25;
        vx = fx_ * fwd + (hs(10) - 0.5) * 8; vz = fz_ * fwd + (hs(11) - 0.5) * 8; vy = 2 + hs(12) * 10;
      } else {
        // disintegration: blown out by the blast wind
        py = hs(7) * H;
        t0 = tHit + hs(8) * 0.15;
        const sf = clamp(2.5 / s, 0.25, 1.6);
        const sp = uw * (0.12 + 0.45 * hs(9)) * sf;
        const spread = (hs(10) - 0.5) * 0.6;
        const cs = Math.cos(spread), sn = Math.sin(spread);
        vx = (ux * cs - uz * sn) * sp + wind[0] * 2; vz = (ux * sn + uz * cs) * sp - wind[1] * 2;
        vy = 2 + hs(11) * 14 * sf;
      }
      const kd = 0.05 + 0.55 / s;
      const tl = landTime(py, vy, kd, sy * 0.4);
      a0[o * 4] = px; a0[o * 4 + 1] = py; a0[o * 4 + 2] = pz; a0[o * 4 + 3] = t0;
      a1[o * 4] = vx; a1[o * 4 + 1] = vy; a1[o * 4 + 2] = vz; a1[o * 4 + 3] = kd;
      a2[o * 4] = sx; a2[o * 4 + 1] = sy; a2[o * 4 + 2] = sz; a2[o * 4 + 3] = t0 + tl;
      const col = B.col;
      a3[o * 4] = (hs(13) - 0.5) * 6 / Math.sqrt(s);
      a3[o * 4 + 1] = (col[i * 3] + col[i * 3 + 1] + col[i * 3 + 2]) / 765;
      a3[o * 4 + 2] = hs(14);
      a3[o * 4 + 3] = bMisc[i * 4];
    }
  }
  return { n: o, a0, a1, a2, a3 };
}

function genDust(city: City, fx: Effects, gx: number, gz: number, bDmg: Float32Array, bFall: Float32Array, P: Float32Array, budget: number, rng: () => number): DustSet {
  const B = city.buildings;
  const a0 = new Float32Array(budget * 4), a1 = new Float32Array(budget * 4), a2 = new Float32Array(budget * 4);
  let o = 0;
  // 40% to the blast-raised dust skirt behind the shock front
  const r2 = Math.min(fx.rangeForPsi(1.5), 60000);
  const nSkirt = fx.highAltitude ? 0 : Math.floor(budget * 0.4);
  for (let k = 0; k < nSkirt && r2 > 10; k++, o++) {
    const r = r2 * Math.sqrt(rng());
    const a = rng() * Math.PI * 2;
    const x = gx + Math.cos(a) * r, z = gz + Math.sin(a) * r;
    if (sampleRaster(city.innerCPU, x, -z, 0) > 0.5 && rng() < 0.7) { o--; continue; }
    const p = fx.overpressure(r);
    const t0 = fx.arrival(r);
    const uw = fx.windSpeed(p);
    a0[o * 4] = x; a0[o * 4 + 1] = 2; a0[o * 4 + 2] = z; a0[o * 4 + 3] = t0;
    a1[o * 4] = Math.cos(a) * uw * 0.25; a1[o * 4 + 1] = Math.sin(a) * uw * 0.25; a1[o * 4 + 2] = 2 + rng() * 6 + Math.min(20, p * 0.4); a1[o * 4 + 3] = 90 + rng() * 600;
    a2[o * 4] = 12 + r * 0.012 + rng() * 20; a2[o * 4 + 1] = 0.25 + rng() * 0.5; a2[o * 4 + 2] = 0.45 + rng() * 0.25; a2[o * 4 + 3] = rng();
  }
  // the rest to collapse clouds, weighted by building volume
  const idx: number[] = []; const w: number[] = []; let ws = 0;
  for (let i = 0; i < B.n; i++) {
    const m = bDmg[i * 4 + 2];
    if (m === 0 || m === 5) continue;
    const v = Math.pow(B.w[i] * B.d[i] * B.h[i], 0.6);
    idx.push(i); w.push(v); ws += v;
  }
  const left = budget - o;
  for (let c = 0; c < idx.length && o < budget; c++) {
    const i = idx[c];
    let cnt = Math.max(0, Math.round((w[c] / ws) * left));
    if (cnt === 0 && rng() < (w[c] / ws) * left) cnt = 1;
    const mode = bDmg[i * 4 + 2];
    const t0 = mode === 3 ? bDmg[i * 4] : bDmg[i * 4] + 0.3;
    const t1 = bFall[i * 4 + 3];
    const big = Math.sqrt(B.w[i] * B.d[i]);
    for (let k = 0; k < cnt && o < budget; k++, o++) {
      const a = rng() * Math.PI * 2;
      const rr = big * 0.5 * Math.sqrt(rng());
      a0[o * 4] = B.x[i] + Math.cos(a) * rr; a0[o * 4 + 1] = 3 + rng() * Math.min(B.h[i], 40) * 0.5; a0[o * 4 + 2] = B.z[i] + Math.sin(a) * rr;
      a0[o * 4 + 3] = t0 + rng() * Math.max(0.2, t1 - t0);
      const sp = (mode === 3 ? 25 : 8) + rng() * (B.h[i] > 80 ? 30 : 14);
      a1[o * 4] = Math.cos(a) * sp; a1[o * 4 + 1] = Math.sin(a) * sp; a1[o * 4 + 2] = 0.5 + rng() * 3; a1[o * 4 + 3] = 120 + rng() * 900;
      a2[o * 4] = 6 + big * 0.25 + rng() * 10; a2[o * 4 + 1] = 0.12 + rng() * 0.3; a2[o * 4 + 2] = 0.55 + rng() * 0.25; a2[o * 4 + 3] = rng();
    }
  }
  void P;
  return { n: o, a0, a1, a2 };
}

function genSmoke(fire: FireGrid, gx: number, gz: number, budget: number, rng: () => number): SmokeSet {
  const a0 = new Float32Array(budget * 4), a1 = new Float32Array(budget * 4);
  const cells: number[] = []; const w: number[] = []; let ws = 0;
  for (let k = 0; k < fire.tIgn.length; k++) if (fire.tIgn[k] < 1e8) { const v = fire.fuel[k] + 0.05; cells.push(k); w.push(v); ws += v; }
  if (!cells.length) return { n: 0, a0, a1 };
  const cdf: number[] = []; let acc = 0; for (const v of w) { acc += v / ws; cdf.push(acc); }
  const cell = (2 * fire.half) / fire.res;
  let o = 0;
  for (; o < budget; o++) {
    const u = rng();
    let lo = 0, hi = cdf.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (cdf[m] < u) lo = m + 1; else hi = m; }
    const k = cells[lo];
    const i = k % fire.res, j = (k / fire.res) | 0;
    a0[o * 4] = gx - fire.half + (i + rng()) * cell; a0[o * 4 + 1] = gz - fire.half + (j + rng()) * cell;
    a0[o * 4 + 2] = fire.tIgn[k]; a0[o * 4 + 3] = fire.burn[k];
    a1[o * 4] = fire.fuel[k] * (fire.firestorm ? 1.6 : 1); a1[o * 4 + 1] = rng(); a1[o * 4 + 2] = rng(); a1[o * 4 + 3] = 90 + rng() * 240;
  }
  return { n: o, a0, a1 };
}

function solveTrees(city: City, fx: Effects, gx: number, gz: number, fire: FireGrid): Float32Array {
  const T = city.trees;
  const out = new Float32Array(T.n * 4);
  const fs = fire.res / (2 * fire.half);
  for (let i = 0; i < T.n; i++) {
    const dx = T.x[i] - gx, dz = T.z[i] - gz, r = Math.hypot(dx, dz);
    const p = fx.damagePsi(r, 0.5);
    const p50 = [4.0, 4.6, 6.5, 14][T.kind[i]] * Math.exp(0.3 * gauss(() => hash2(i, 51) || 0.5));
    const tHit = fx.arrival(r);
    let blow = 0;
    if (p > p50) blow = Math.atan2(dz, dx) + (hash2(i, 53) - 0.5) * 0.4 + 10; // >=10 encodes "blown down"
    const q = fx.thermal(r);
    const scorch = clamp((q - fx.burnThreshold(3) * 1.5) / (fx.burnThreshold(3) * 3), 0, 1);
    let tb = 1e9;
    const ci = Math.floor((T.x[i] - gx + fire.half) * fs), cj = Math.floor((T.z[i] - gz + fire.half) * fs);
    if (ci >= 0 && cj >= 0 && ci < fire.res && cj < fire.res) { const t = fire.tIgn[cj * fire.res + ci]; if (t < 1e8) tb = t + hash2(i, 57) * 600; }
    if (r < fx.fireballMax) { tb = 0.01; blow = 0; }
    out[i * 4] = tHit; out[i * 4 + 1] = blow; out[i * 4 + 2] = scorch; out[i * 4 + 3] = tb;
  }
  return out;
}

function makeFallout(fx: Effects, gx: number, gz: number, half: number, res: number): FalloutGrid {
  const h1 = new Float32Array(res * res), arr = new Float32Array(res * res);
  if (fx.localFalloutFrac > 0) {
    const cell = (2 * half) / res;
    for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) {
      // grid centred on the city origin (not GZ) so it aligns with the ground textures
      const x = -half + (i + 0.5) * cell, z = -half + (j + 0.5) * cell;
      const ex = x - gx, ny = -(z - gz);
      h1[j * res + i] = fx.falloutH1(ex, ny);
      arr[j * res + i] = fx.falloutArrival(ex, ny);
    }
  }
  return { res, half, h1, arr };
}

function casualties(city: City, fx: Effects, gx: number, gz: number, fire: FireGrid, day: boolean): CasualtyResult {
  const pop = city.pop; const grid = day ? pop.day : pop.night;
  const res = pop.res, half = pop.half, cell = (2 * half) / res;
  const NB = 140; const tMin = 0.05, tMax = 100 * 365.25 * 86400;
  const lt0 = Math.log(tMin), lt1 = Math.log(tMax);
  const bins = new Float32Array(NB), injBins = new Float32Array(NB), binT = new Float32Array(NB);
  for (let b = 0; b < NB; b++) binT[b] = Math.exp(lt0 + ((b + 1) / NB) * (lt1 - lt0));
  const addAt = (arr: Float32Array, t: number, v: number) => {
    const b = clamp(Math.floor(((Math.log(Math.max(t, tMin)) - lt0) / (lt1 - lt0)) * NB), 0, NB - 1);
    arr[b] += v;
  };
  const R = Math.min(half * 1.42, fx.maxRadius() * 1.1 + 5000);
  const f = { day, promptPF: 2.2, falloutPF: fx.env.shelterPF };
  let deaths = 0, injuries = 0, blast = 0, thermal = 0, rad = 0, fireD = 0, fo = 0, exposed = 0, cancer = 0;
  const psiLv = [20, 5, 1];
  const within = psiLv.map((p) => ({ psi: p, pop: 0, r: fx.rangeForPsi(p) }));
  const fs = fire.res / (2 * fire.half);
  const DAY = 86400;
  const sample = (x: number, z: number, n: number) => {
    const r = Math.hypot(x - gx, z - gz);
    if (r > R) return;
    for (const w of within) if (r < w.r) w.pop += n;
    const ex = x - gx, ny = -(z - gz);
    let foDose = 0, tArr = 0;
    if (fx.localFalloutFrac > 0) {
      const h1 = fx.falloutH1(ex, ny);
      tArr = fx.falloutArrival(ex, ny);
      foDose = Effects.falloutDose(h1, tArr, tArr + 24 * 14);
    }
    const c = casualtyAt(fx, r, foDose, f);
    // fire deaths: people trapped in burning areas
    let pFire = 0, tF = 1e9;
    const ci = Math.floor((x - gx + fire.half) * fs), cj = Math.floor((z - gz + fire.half) * fs);
    if (ci >= 0 && cj >= 0 && ci < fire.res && cj < fire.res) {
      tF = fire.tIgn[cj * fire.res + ci];
      if (tF < 1e8) {
        const p = fx.damagePsi(r, 0.15);
        // people pinned under debris (2–14 psi) cannot flee; elsewhere most escape the fire front
        const trapped = p > 2 && p < 14 ? 1 : 0.25;
        pFire = clamp(fire.fuel[cj * fire.res + ci] * (fire.firestorm ? 0.38 : 0.16) * trapped, 0, 0.5);
      }
    }
    const survive = 1 - c.dead;
    const dFire = survive * pFire;
    const dead = c.dead + dFire;
    const inj = Math.max(0, c.injured * (1 - pFire));
    deaths += dead * n; injuries += inj * n;
    blast += c.blast * n; thermal += c.thermal * n; rad += c.rad * n; fireD += dFire * n; fo += c.fallout * n;
    if (c.dead > 0.001 || inj > 0.001) exposed += n;
    const tHit = fx.arrival(r);
    addAt(bins, tHit, c.blast * n);
    // burns kill over days–weeks
    addAt(bins, tHit + 6 * 3600, c.thermal * n * 0.3); addAt(bins, tHit + 4 * DAY, c.thermal * n * 0.5); addAt(bins, tHit + 25 * DAY, c.thermal * n * 0.2);
    const dose = fx.promptDose(r) / f.promptPF;
    const tRad = dose > 50 ? 1.5 * DAY : dose > 10 ? 8 * DAY : 30 * DAY;
    addAt(bins, tRad, c.rad * n);
    addAt(bins, tF + 2 * 3600, dFire * n);
    addAt(bins, tArr * 3600 + 28 * DAY, c.fallout * n);
    addAt(injBins, tHit, inj * n);
    // excess cancer (linear no-threshold, 5%/Sv) among survivors with dose > 10 mSv
    const sv = dose + foDose / 100 / f.falloutPF;
    if (sv > 0.01) cancer += (1 - dead) * n * Math.min(1, 0.05 * sv);
  };
  // cells around ground zero are integrated on a finer sub-grid so that small weapons resolve
  const S = clamp(Math.ceil(cell / Math.max(8, fx.rangeForPsi(5) / 3)), 1, 24);
  for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) {
    const n = grid[j * res + i];
    if (n <= 0) continue;
    const x = -half + (i + 0.5) * cell, z = -half + (j + 0.5) * cell; // three coords (z = south)
    if (S > 1 && Math.hypot(x - gx, z - gz) < cell * 2.5) {
      const sn = n / (S * S);
      for (let b = 0; b < S; b++) for (let a = 0; a < S; a++) sample(x + ((a + 0.5) / S - 0.5) * cell, z + ((b + 0.5) / S - 0.5) * cell, sn);
    } else sample(x, z, n);
  }
  // regional fallout beyond the city grid (rural population + towns)
  let regional = 0;
  if (fx.localFalloutFrac > 0) {
    const ro = 128, oh = OUTER, oc = (2 * oh) / ro;
    const ruralKm2 = city.ruralDensity;
    for (let j = 0; j < ro; j++) for (let i = 0; i < ro; i++) {
      const x = -oh + (i + 0.5) * oc, z = -oh + (j + 0.5) * oc;
      if (Math.abs(x) < half && Math.abs(z) < half) continue;
      if (sampleRaster(city.outer, x, -z, 0) > 0.5) continue;
      const urb = sampleRaster(city.outer, x, -z, 1);
      const n = (oc / 1000) ** 2 * (ruralKm2 + urb * 2500);
      const ex = x - gx, ny = -(z - gz);
      const h1 = fx.falloutH1(ex, ny);
      if (h1 < 0.5) continue;
      const ta = fx.falloutArrival(ex, ny);
      const dGy = Effects.falloutDose(h1, ta, ta + 24 * 14) / 100 / f.falloutPF;
      const pd = lognormP(dGy, 4.5, 0.32);
      regional += pd * n;
      addAt(bins, ta * 3600 + 30 * DAY, pd * n);
      if (dGy > 0.01) cancer += (1 - pd) * n * Math.min(1, 0.05 * dGy);
    }
  }
  // cumulative
  for (let b = 1; b < NB; b++) { bins[b] += bins[b - 1]; injBins[b] += injBins[b - 1]; }
  addAtCancer(bins, binT, cancer);
  return {
    deaths: deaths + regional, injuries, exposed, blast, thermal, rad, fire: fireD, fallout: fo, regionalFallout: regional,
    bins, injBins, binT, withinPsi: within.map((w) => ({ psi: w.psi, pop: w.pop })), cancer,
  };
}

function addAtCancer(bins: Float32Array, binT: Float32Array, cancer: number) {
  // spread excess cancer deaths over years 5–60 (solid cancers), leukaemia earlier
  const Y = 365.25 * 86400;
  for (let b = 0; b < bins.length; b++) {
    const y = binT[b] / Y;
    const frac = y < 2 ? 0 : Math.min(1, (y - 2) / 50);
    bins[b] += cancer * frac;
  }
}
