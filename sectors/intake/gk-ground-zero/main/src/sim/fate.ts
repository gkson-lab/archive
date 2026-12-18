// "What happens to a person/animal standing here?" — combines every damage mechanism at a
// point (fireball, blast, thermal, prompt radiation, fire, fallout) for a given organism and
// shelter, and reports the earliest lethal mechanism with its timing.
import { Effects, lognormP, fmtTime } from '../physics/effects';
import type { Solution } from './solver';
import type { Species, Shelter } from '../data/species';

export type FateStatus = 'vap' | 'dead' | 'dying' | 'inj' | 'ok';
export interface Fate { status: FateStatus; label: string; lines: string[]; tDeath: number }

const DAY = 86400;

export function pointPhysics(sol: Solution, x: number, z: number, t: number) {
  const fx = sol.fx;
  const r = Math.hypot(x - sol.gx, z - sol.gz);
  const slant = Math.hypot(r, fx.h);
  const p = fx.overpressure(r);
  const q = fx.thermal(r);
  const dose = fx.promptDose(r);
  const tArr = fx.arrival(r);
  const wind = fx.windSpeed(p);
  const ex = x - sol.gx, ny = -(z - sol.gz);
  const h1 = fx.falloutH1(ex, ny);
  const foArr = fx.falloutArrival(ex, ny);
  const th = t / 3600;
  const foRate = th > foArr ? Effects.falloutRate(h1, th) : 0;
  const foDoseNow = th > foArr ? Effects.falloutDose(h1, foArr, th) : 0;
  const foDose2w = Effects.falloutDose(h1, foArr, foArr + 336);
  const F = sol.fire;
  const ci = Math.floor((x - sol.gx + F.half) / (2 * F.half) * F.res), cj = Math.floor((z - sol.gz + F.half) / (2 * F.half) * F.res);
  let fireT = 1e9, fireBurn = 0;
  if (ci >= 0 && cj >= 0 && ci < F.res && cj < F.res) { fireT = F.tIgn[cj * F.res + ci]; fireBurn = F.burn[cj * F.res + ci]; }
  const inFireball = fx.fireballTouches && slant < fx.fireballMax * 0.95;
  const inCrater = r < fx.craterR;
  return { r, slant, p, pe: fx.damagePsi(r, 0.15), pg: fx.damagePsi(r, 0.02), q, dose, tArr, wind, h1, foArr, foRate, foDoseNow, foDose2w, fireT, fireBurn, inFireball, inCrater, dyn: fx.dynamicPressure(p) };
}

export function fate(sol: Solution, x: number, z: number, t: number, sp: Species, sh: Shelter, day: boolean): Fate {
  const fx = sol.fx;
  const P = pointPhysics(sol, x, z, t);
  const lines: string[] = [];
  const plant = sp.group === 'Plant';
  const aquatic = sp.group === 'Aquatic';
  const kill = plant ? 'Destroyed' : 'Killed';
  let tDeath = Infinity, cause = '';
  const lethal = (tt: number, c: string) => { if (tt < tDeath) { tDeath = tt; cause = c; } };
  let injured = false;

  if (P.inFireball || P.inCrater) {
    const tv = Math.min(fx.fireballTime, P.tArr) * 0.5;
    return { status: t >= tv ? 'vap' : 'ok', label: t >= tv ? 'Vaporised' : 'Unaware', lines: [P.inCrater ? 'Inside the crater: the ground itself is excavated and ejected.' : `Inside the fireball (${Math.round(fx.fireballMax)} m radius) — temperatures of millions of degrees. Nothing survives, not even tardigrades or spores.`], tDeath: tv };
  }
  // thermal pulse
  const exposed = sh.thermal > 0 && (day || sh.id === 'open') && !aquatic;
  const Q = P.q * (exposed ? sh.thermal : 0);
  if (Q > 0.5) {
    const b3 = fx.burnThreshold(3) * sp.burnMult, b2 = fx.burnThreshold(2) * sp.burnMult, b1 = fx.burnThreshold(1) * sp.burnMult;
    const tq = fx.tMaxThermal;
    if (Q > b3 * 2.2) { lines.push(`Thermal flash ${Q.toFixed(0)} cal/cm²: charred instantly.`); lethal(tq, 'thermal flash'); }
    else if (Q > b3) { lines.push(`${Q.toFixed(1)} cal/cm²: third-degree burns over exposed skin; usually fatal within days without a burns unit.`); lethal(tq + 4 * DAY, 'third-degree burns'); }
    else if (Q > b2) { lines.push(`${Q.toFixed(1)} cal/cm²: blistering second-degree burns.`); injured = true; }
    else if (Q > b1) { lines.push(`${Q.toFixed(1)} cal/cm²: first-degree (sunburn-like) burns.`); injured = true; }
  }
  if (sp.eyes && !aquatic && (sh.id === 'open' || sh.id === 'car')) {
    if (P.slant < fx.retinalBurnRange()) lines.push('Looking toward the flash would cause permanent retinal burns.');
    else if (P.slant < fx.flashBlindRange()) lines.push('Temporary flash blindness for up to several minutes.');
  }
  // blast
  const p = P.p, pe = P.pe;
  if (p > 0.2) {
    const pP50 = aquatic ? 60 : sp.blastP50;
    let pd = lognormP(pe, pP50, 0.45);
    let why = '';
    if (sh.collapseP50 > 0 && !aquatic && !plant) {
      const pc = lognormP(pe, sh.collapseP50, 0.3);
      const pdc = pc * sh.collapseLethal;
      const pShield = lognormP(pe, pP50 * 2.5, 0.45);
      const comb = 1 - (1 - pdc) * (1 - pShield);
      if (pc > 0.5) why = `${p.toFixed(1)} psi collapses the ${sh.name.toLowerCase().includes('car') ? 'car' : 'structure'} around them (${Math.round(pc * 100)}% chance), crushing occupants.`;
      pd = comb;
      if (P.pg > 0.8 && pc < 0.5 && (sh.id === 'house' || sh.id === 'office' || sh.id === 'car')) { lines.push(`Windows implode at ${p.toFixed(1)} psi — lacerations from flying glass.`); injured = true; }
    } else if (!plant) {
      why = `${p.toFixed(1)} psi with ${Math.round(P.wind * 3.6)} km/h winds: thrown and struck by debris.`;
    } else why = `${p.toFixed(1)} psi and ${Math.round(P.wind * 3.6)} km/h winds.`;
    if (pd > 0.5) { lines.push(why || `${p.toFixed(1)} psi blast.`); lethal(P.tArr, 'blast'); }
    else if (pd > 0.12 || (plant && pe > sp.blastP50 * 0.6)) { lines.push((why || `${p.toFixed(1)} psi blast.`) + (plant ? ' Stripped of leaves and branches.' : ` Serious injuries likely (${Math.round(pd * 100)}% fatal).`)); injured = true; }
    else if (pe > 1 && !plant) { lines.push(`${p.toFixed(1)} psi blast — knocked down, possible injuries.`); injured = true; }
  }
  // prompt radiation
  const aqPF = aquatic ? 6 : 1;
  const D = P.dose / sh.promptPF / aqPF;
  const L = sp.ld50Gy;
  if (D > 0.01) {
    if (D > L * 4) { lines.push(`Prompt radiation ${D.toFixed(1)} Gy (${(D / L).toFixed(0)}× LD50): central-nervous or gut syndrome, death within days.`); lethal(P.tArr + 2 * DAY, 'radiation'); }
    else if (D > L) { lines.push(`Prompt radiation ${D.toFixed(1)} Gy — above the LD50 of ${L} Gy; likely fatal in 2–6 weeks.`); lethal(P.tArr + 21 * DAY, 'radiation'); }
    else if (D > L * 0.25) { lines.push(`Prompt radiation ${D.toFixed(2)} Gy: radiation sickness; recovery likely with care.`); injured = true; }
    else lines.push(`Prompt radiation ${D >= 0.1 ? D.toFixed(2) + ' Gy' : (D * 1000).toFixed(0) + ' mGy'} — small rise in lifetime cancer risk.`);
  }
  // fire
  if (P.fireT < 1e8 && !aquatic) {
    const storm = sol.fire.firestorm;
    if (sh.id === 'basement') {
      if (storm) { lines.push(`Firestorm overhead from ${fmtTime(P.fireT)}: shelters fill with carbon monoxide and heat.`); lethal(P.fireT + 3600, 'firestorm asphyxiation'); }
      else lines.push(`Fire sweeps overhead at ${fmtTime(P.fireT)}; shelter likely survives.`);
    } else if (plant) { lines.push(`Burned in the mass fire at ${fmtTime(P.fireT)}.`); lethal(P.fireT, 'fire'); }
    else if (tDeath > P.fireT && (pe > 4 || storm)) { lines.push(`Trapped by fire at ${fmtTime(P.fireT)} amid collapsed streets.`); lethal(P.fireT + 600, 'fire'); }
    else lines.push(`Fire reaches this block at ${fmtTime(P.fireT)} — must flee.`);
  }
  // fallout
  if (fx.localFalloutFrac > 0 && P.h1 > 0.05) {
    const Df = P.foDose2w / 100 / sh.falloutPF / aqPF;
    const tA = P.foArr * 3600;
    if (Df > 0.01) {
      if (Df > L * 1.3) { lines.push(`Fallout arrives ${fmtTime(tA)}: ${Df.toFixed(1)} Gy over two weeks if they stay — lethal.`); lethal(tA + 14 * DAY, 'fallout'); }
      else if (Df > L * 0.3) { lines.push(`Fallout arrives ${fmtTime(tA)}: ${Df.toFixed(2)} Gy over two weeks — radiation sickness.`); injured = true; }
      else lines.push(`Fallout arrives ${fmtTime(tA)}: ${Df >= 0.1 ? Df.toFixed(2) + ' Gy' : (Df * 1000).toFixed(0) + ' mGy'} two-week dose.`);
    }
  }
  if (!lines.length) lines.push(p > 0.05 ? `Hears the blast ${P.tArr.toFixed(0)} s after the flash; ${p.toFixed(2)} psi rattles windows.` : 'Beyond the reach of direct effects.');
  let status: FateStatus = 'ok', label = 'Unharmed';
  if (tDeath < Infinity) {
    if (t >= tDeath) { status = 'dead'; label = kill; }
    else if (t >= Math.min(P.tArr, fx.tMaxThermal) || t >= 0) { status = 'dying'; label = `${plant ? 'Doomed' : 'Fatal'} · ${fmtTime(tDeath).replace('T+', '')}`; }
  } else if (injured) { status = 'inj'; label = plant ? 'Damaged' : 'Injured'; }
  if (t < 0) { status = 'ok'; label = 'Unaware'; }
  void cause;
  return { status, label, lines, tDeath };
}
