// The explosion itself: incandescent fireball, shock shell and Wilson condensation cloud,
// and the mushroom cloud — a toroidal vortex ring with stem, base surge and wind shear,
// simulated on the CPU each frame and depth-sorted for correct translucency.
import * as THREE from 'three';
import type { Engine } from './engine';
import type { Solution } from '../sim/solver';
import { puffMaterial, quadGeometry } from './particles';
import { NOISE } from './glsl';
import { mulberry32, clamp, smoothstep } from '../core/util';

const CLOUD_V = /* glsl */ `
attribute vec4 aP; attribute vec4 aC; attribute vec4 aE;
varying vec2 vUv; varying vec4 vCol; varying vec4 vEm; varying vec3 vWP;
void main(){
  vec4 mv = viewMatrix * vec4(aP.xyz, 1.0);
  mv.xy += position.xy * aP.w;
  gl_Position = projectionMatrix * mv;
  vUv = uv; vCol = aC; vEm = aE; vWP = aP.xyz;
}
`;

const FIREBALL_V = /* glsl */ `
varying vec3 vN; varying vec3 vP; varying vec3 vV;
void main(){
  vN = normalize(normalMatrix * normal);
  vP = position;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}
`;
const FIREBALL_F = /* glsl */ `
uniform float uTemp; uniform float uBright; uniform float uTime; uniform float uAlpha; uniform float uSeed;
varying vec3 vN; varying vec3 vP; varying vec3 vV;
${NOISE}
void main(){
  float mu = clamp(dot(vN, vV), 0.0, 1.0);
  float n = gkFbm3(vP * 2.6 + vec3(0.0, -uTime * 0.6, uSeed));
  float n2 = gkFbm3(vP * 6.0 + vec3(uTime * 0.3, 0.0, uSeed * 2.0));
  float temp = uTemp * (0.72 + 0.45 * n + 0.15 * n2) * (0.75 + 0.35 * mu);
  vec3 c = gkHeat(temp) * uBright * (0.6 + 0.8 * n);
  // limb darkening + dark convective cells as it cools
  c *= mix(1.0, smoothstep(0.25, 0.7, n), smoothstep(0.6, 0.15, uTemp));
  float a = uAlpha * mix(1.0, smoothstep(0.0, 0.5, mu + n * 0.3), 0.3);
  gl_FragColor = vec4(c, a);
}
`;

const SHELL_V = /* glsl */ `
varying vec3 vN; varying vec3 vV; varying vec3 vW;
void main(){
  vN = normalize(normalMatrix * normal);
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vec4 mv = viewMatrix * w;
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}
`;
const SHELL_F = /* glsl */ `
uniform float uStrength; uniform vec3 uColor; uniform float uCond; uniform float uTime;
varying vec3 vN; varying vec3 vV; varying vec3 vW;
${NOISE}
void main(){
  if (vW.y < 0.0) discard;
  float mu = abs(dot(vN, vV));
  float rim = pow(1.0 - mu, 12.0) * uStrength * 0.35;
  float n = gkFbm(vW.xz * 0.004 + vW.y * 0.003);
  float cond = uCond * smoothstep(0.35, 0.75, n) * (0.4 + 0.6 * (1.0 - mu));
  vec3 c = uColor * rim * 1.6 + vec3(0.95) * cond;
  float a = clamp(rim * 0.35 + cond, 0.0, 1.0);
  gl_FragColor = vec4(c, a);
}
`;

interface Part { role: number; a: number; b: number; c: number; d: number; s: number }

export class Explosion {
  fireball: THREE.Mesh;
  fbMat: THREE.ShaderMaterial;
  shell: THREE.Mesh;
  shellMat: THREE.ShaderMaterial;
  cloud: THREE.Mesh;
  cloudG = quadGeometry();
  cloudM: THREE.ShaderMaterial;
  private parts: Part[] = [];
  private aP!: THREE.InstancedBufferAttribute; private aC!: THREE.InstancedBufferAttribute; private aE!: THREE.InstancedBufferAttribute;
  private tmpP = new Float32Array(0); private tmpC = new Float32Array(0); private tmpE = new Float32Array(0); private depth = new Float32Array(0);
  private order = new Uint32Array(0);
  private sol: Solution | null = null;
  flashEl: HTMLDivElement;
  capacity: number;

  constructor(private engine: Engine, puff: THREE.Texture, flashEl: HTMLDivElement) {
    this.flashEl = flashEl;
    this.fbMat = new THREE.ShaderMaterial({
      uniforms: { uTemp: { value: 1 }, uBright: { value: 1 }, uTime: engine.U.uTime, uAlpha: { value: 1 }, uSeed: { value: 0 } },
      vertexShader: FIREBALL_V, fragmentShader: FIREBALL_F, transparent: true, depthWrite: false,
    });
    this.fireball = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 48), this.fbMat);
    this.fireball.visible = false; this.fireball.renderOrder = 8; this.fireball.frustumCulled = false;
    engine.scene.add(this.fireball);
    this.shellMat = new THREE.ShaderMaterial({
      uniforms: { uStrength: { value: 0 }, uColor: { value: new THREE.Color(0.75, 0.85, 1) }, uCond: { value: 0 }, uTime: engine.U.uTime },
      vertexShader: SHELL_V, fragmentShader: SHELL_F, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.NormalBlending,
    });
    this.shell = new THREE.Mesh(new THREE.SphereGeometry(1, 128, 64), this.shellMat);
    this.shell.visible = false; this.shell.renderOrder = 7; this.shell.frustumCulled = false;
    engine.scene.add(this.shell);
    this.cloudM = puffMaterial(engine, puff, CLOUD_V);
    this.cloud = new THREE.Mesh(this.cloudG, this.cloudM);
    this.cloud.frustumCulled = false; this.cloud.renderOrder = 9;
    engine.scene.add(this.cloud);
    this.capacity = 0;
  }

  private alloc(n: number) {
    if (n <= this.capacity) return;
    this.capacity = n;
    this.tmpP = new Float32Array(n * 4); this.tmpC = new Float32Array(n * 4); this.tmpE = new Float32Array(n * 4);
    this.depth = new Float32Array(n); this.order = new Uint32Array(n);
    this.cloudG.dispose();
    this.aP = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.aC = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.aE = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.cloudG.setAttribute('aP', this.aP); this.cloudG.setAttribute('aC', this.aC); this.cloudG.setAttribute('aE', this.aE);
  }

  setSolution(sol: Solution | null, budget: number) {
    this.sol = sol;
    this.parts = [];
    if (!sol) { this.cloudG.instanceCount = 0; this.fireball.visible = false; this.shell.visible = false; return; }
    const fx = sol.fx;
    const rng = mulberry32(99);
    const low = fx.h < fx.fireballMax * 1.6;
    const n = fx.highAltitude ? Math.floor(budget * 0.3) : budget;
    const nStem = fx.highAltitude ? 0 : Math.floor(n * (low ? 0.24 : 0.16));
    const nBase = fx.highAltitude ? 0 : Math.floor(n * (low ? 0.14 : 0.08));
    const nCol = fx.highAltitude || fx.env.humidity < 0.45 ? 0 : Math.floor(n * 0.05);
    const nCap = n - nStem - nBase - nCol;
    for (let i = 0; i < nCap; i++) {
      const dome = rng() < 0.28;
      this.parts.push({ role: dome ? 1 : 0, a: rng() * Math.PI * 2, b: rng() * Math.PI * 2, c: Math.sqrt(rng()), d: rng(), s: rng() });
    }
    for (let i = 0; i < nStem; i++) this.parts.push({ role: 2, a: rng() * Math.PI * 2, b: rng(), c: Math.sqrt(rng()), d: rng(), s: rng() });
    for (let i = 0; i < nBase; i++) this.parts.push({ role: 3, a: rng() * Math.PI * 2, b: rng(), c: rng(), d: rng(), s: rng() });
    for (let i = 0; i < nCol; i++) this.parts.push({ role: 4, a: rng() * Math.PI * 2, b: rng(), c: rng(), d: rng(), s: rng() });
    this.alloc(this.parts.length);
    this.fbMat.uniforms.uSeed.value = rng() * 100;
  }

  update(t: number) {
    const sol = this.sol;
    const e = this.engine;
    const sv = e.U.uSunDir.value.clone().transformDirection(e.camera.matrixWorldInverse);
    this.cloudM.uniforms.uSunView.value.copy(sv);
    this.cloudM.uniforms.uFogDensity.value = (e.scene.fog as THREE.FogExp2).density;
    if (!sol || t < 0) {
      this.cloudG.instanceCount = 0; this.fireball.visible = false; this.shell.visible = false;
      this.flashEl.style.opacity = '0'; e.flashLight.intensity = 0; e.shake = 0;
      return;
    }
    const fx = sol.fx;
    const gx = sol.gx, gz = sol.gz;
    const nuclearLike = fx.nuclear || fx.spec.kind === 'cosmic';
    // ---------------- flash
    const pulse = fx.thermalPulse(t);
    const camD = e.camera.position.distanceTo(new THREE.Vector3(gx, fx.h, gz));
    const fl = nuclearLike ? clamp(pulse * Math.min(1, (fx.fireballMax * 40) / Math.max(camD, 1)) * 1.4, 0, 1) : clamp(pulse * 0.4, 0, 0.5);
    this.flashEl.style.opacity = String(fl * (t < fx.tMaxThermal * 6 ? 1 : 0));
    e.U.uFlash.value = fl;
    // ---------------- fireball
    const tf = fx.fireballTime;
    const fbR = fx.fireballRadiusAt(t);
    const Hfinal = (fx.cloudTop + fx.cloudBase) / 2;
    const riseK = 1 - Math.exp(-Math.max(0, t - tf * 0.5) / fx.riseTau);
    const zc0 = fx.surfaceBurst ? fbR * 0.15 : fx.h;
    const zc = fx.highAltitude ? fx.h : zc0 + (Hfinal - zc0) * riseK * 0.85;
    const temp = 1 / (1 + Math.pow(t / (tf * 2.2), 0.85));
    const fade = 1 - smoothstep(tf * 3, Math.max(tf * 12, fx.riseTau * 0.45), t);
    if (fade > 0.002) {
      this.fireball.visible = true;
      const grow = 1 + 0.25 * smoothstep(tf, tf * 10, t);
      this.fireball.position.set(gx, zc, gz);
      const sq = fx.highAltitude ? 1 : 1 - 0.3 * smoothstep(tf * 2, tf * 15, t);
      this.fireball.scale.set(fbR * grow, fbR * grow * sq, fbR * grow);
      this.fbMat.uniforms.uTemp.value = temp;
      this.fbMat.uniforms.uBright.value = (nuclearLike ? 18 : 9) * (0.15 + Math.pow(temp, 1.5) * 2.5);
      this.fbMat.uniforms.uAlpha.value = fade;
      e.flashLight.position.set(gx, zc, gz);
      e.flashLight.intensity = (nuclearLike ? 25 : 6) * Math.pow(10 * fx.fireballMax, 1.2) * temp * temp * fade * (0.3 + pulse);
      e.flashLight.color.setRGB(1, 0.75 + 0.25 * temp, 0.45 + 0.55 * temp);
    } else { this.fireball.visible = false; e.flashLight.intensity = 0; }
    // ---------------- shock shell + condensation
    const sR = fx.shockSlantAt(t);
    const pFront = fx.overpressure(Math.max(fx.shockRadiusAt(t), 1));
    const strength = fx.highAltitude ? 0 : clamp(Math.log10(1 + pFront) * 0.9, 0, 1.2) * (t > tf * 0.6 ? 1 : 0);
    const W13 = Math.cbrt(Math.max(fx.Y, 1e-6));
    const cond = fx.env.humidity > 0.65 && nuclearLike ? smoothstep(0.08 * W13, 0.2 * W13, t) * (1 - smoothstep(0.3 * W13, 0.75 * W13, t)) * (fx.env.humidity - 0.6) * 2.2 : 0;
    if ((strength > 0.01 || cond > 0.01) && sR > 1) {
      this.shell.visible = true;
      this.shell.position.set(gx, fx.h, gz);
      this.shell.scale.setScalar(sR * (cond > 0.01 ? 0.97 : 1));
      this.shellMat.uniforms.uStrength.value = strength;
      this.shellMat.uniforms.uCond.value = cond;
    } else this.shell.visible = false;
    // camera shake when the front passes the camera
    const camR = Math.hypot(e.camera.position.x - gx, e.camera.position.z - gz);
    const tArr = fx.arrival(camR);
    const dtA = t - tArr;
    const pc = fx.overpressure(camR);
    e.shake = dtA > 0 && dtA < 6 ? clamp(Math.log10(1 + pc) * 0.5, 0, 1.5) * Math.exp(-dtA * 1.2) * Math.min(30, camD * 0.004) : 0;

    // ---------------- mushroom cloud
    const N = this.parts.length;
    if (!N) { this.cloudG.instanceCount = 0; return; }
    const top = fx.cloudTopAt(t);
    const grow = 1 - Math.exp(-t / (fx.riseTau * 1.5));
    const Rc = Math.max(fbR * 1.05, fx.capRadius * (0.12 + 0.88 * grow)) * (1 + Math.max(0, t - 600) / 9000);
    const Th = Math.max(fbR * 1.6, (fx.cloudTop - fx.cloudBase) * (0.35 + 0.65 * grow));
    const Hc = fx.highAltitude ? fx.h : Math.max(zc, top - Th * 0.45);
    const om0 = (Math.PI * 2) / (fx.riseTau * 0.9), Tsp = fx.riseTau * 4;
    const spin = om0 * Tsp * (1 - Math.exp(-t / Tsp));
    const [wx, wz] = [e.U.uWind.value.x, e.U.uWind.value.y];
    const shearT = Math.max(0, t - 45);
    const disp = 1 - smoothstep(1800, 3 * 3600, t);
    const camPos = e.camera.position;
    const fwd = new THREE.Vector3(); e.camera.getWorldDirection(fwd);
    const heat0 = nuclearLike ? Math.exp(-t / (tf * 12 + 1.5)) : Math.exp(-t / (tf * 8 + 0.4));
    const nox = nuclearLike && fx.Y > 5 ? 0.55 * smoothstep(tf * 2, tf * 6, t) * (1 - smoothstep(18, 90, t)) : 0;
    const fine = clamp(Math.sqrt(4000 / Math.max(1, N)), 0.55, 1);
    const surf = fx.surfaceBurst || fx.h < fx.fireballMax * 1.6;
    const shockR = fx.shockRadiusAt(t);
    const night = e.U.uNight.value;
    const sunC = e.U.uSunDir.value;
    const amb = night ? 0.06 : 0.45;
    let cnt = 0;
    for (let i = 0; i < N; i++) {
      const p = this.parts[i];
      let x = 0, y = 0, z = 0, size = 0, alpha = 0, r = 0.8, g = 0.78, b = 0.76, em = 0, nx = 0, ny = 1, nz = 0;
      if (p.role === 0 || p.role === 1) {
        // cap: torus with poloidal circulation, plus a domed top
        const Rm = Rc * 0.58, am = Rc * 0.44 * (0.55 + 0.45 * p.c);
        const psi = p.b + spin * (0.6 + 0.4 * p.d);
        const ca = Math.cos(p.a), sa = Math.sin(p.a);
        if (p.role === 0) {
          const rr = Rm + am * Math.cos(psi);
          x = ca * rr; z = sa * rr; y = (Th * 0.5) * Math.sin(psi) * (0.55 + 0.45 * p.c);
          nx = Math.cos(psi) * ca; nz = Math.cos(psi) * sa; ny = Math.sin(psi);
        } else {
          const rr = Rm * 1.05 * Math.sqrt(p.c);
          x = ca * rr; z = sa * rr; y = Th * (0.18 + 0.32 * Math.sqrt(1 - p.c * p.c) * (0.7 + 0.3 * p.d));
          nx = ca * p.c * 0.6; nz = sa * p.c * 0.6; ny = 0.8;
        }
        // early: compact within the fireball
        const comp = smoothstep(0, tf * 6, t);
        x *= 0.35 + 0.65 * comp; z *= 0.35 + 0.65 * comp; y *= 0.5 + 0.5 * comp;
        y += Hc;
        size = Rc * (0.12 + 0.1 * p.s) * (p.role === 1 ? 1.15 : 1) * (0.7 + 0.3 * fine) * (1 + 1.2 * (1 - comp));
        alpha = (0.72 + 0.22 * p.s) * disp;
        // stratospheric anvil spreading for large yields
        const anvil = fx.cloudTop > 16000 ? smoothstep(300, 2400, t) : 0;
        if (anvil > 0) { const f = 1 + anvil * 1.4 * p.c; x *= f; z *= f; y = Hc + (y - Hc) * (1 - 0.5 * anvil); }
        const hf = clamp(y / Math.max(fx.cloudTop, 1), 0, 1.2);
        x += wx * shearT * (0.4 + 0.8 * hf); z += wz * shearT * (0.4 + 0.8 * hf);
        const hot = heat0 * (1 - p.c * 0.6);
        em = hot;
        const lower = 0.5 - 0.5 * ny;
        const base = 0.84 - lower * 0.32;
        r = base; g = base * 0.98; b = base * 0.96;
        if (nox > 0) { r = r * (1 - nox) + 0.58 * nox; g = g * (1 - nox) + 0.4 * nox; b = b * (1 - nox) + 0.3 * nox; }
        if (surf) { const dirt = smoothstep(10, 90, t) * 0.35; r -= dirt * 0.25; g -= dirt * 0.28; b -= dirt * 0.3; }
      } else if (p.role === 2) {
        // stem: rising column of dust and debris drawn in by the afterwinds
        const stemTop = Math.max(0, Hc - Th * 0.35);
        const air = surf ? 1 : smoothstep(0, 1, 1 - fx.h / (fx.fireballMax * 3));
        const reach = surf ? 1 : 0.35 + 0.65 * air;
        const form = smoothstep(fx.riseTau * 0.08, fx.riseTau * 0.9, t);
        const L = stemTop * reach * form;
        if (L < 5) continue;
        const f = (p.b + t * 0.004 * (1 + p.d)) % 1;
        const yy = f * L;
        const Rs0 = fx.capRadius * 0.12 * (1 + Math.max(0, t - 120) / 900);
        const fr = yy / Math.max(stemTop, 1);
        const rs = Rs0 * (1 + 2.2 * Math.pow(1 - fr, 6) + 2.6 * Math.pow(fr, 8)) * (0.25 + 0.75 * p.c);
        x = Math.cos(p.a) * rs; z = Math.sin(p.a) * rs; y = yy;
        nx = Math.cos(p.a); nz = Math.sin(p.a); ny = 0.2;
        const hf = clamp(y / Math.max(fx.cloudTop, 1), 0, 1);
        x += wx * shearT * (0.3 + 0.8 * hf); z += wz * shearT * (0.3 + 0.8 * hf);
        size = Rs0 * (0.55 + 0.45 * p.s) * (1 + 0.6 * Math.pow(fr, 6)) * (0.6 + 0.4 * fine);
        alpha = (0.5 + 0.3 * p.s) * disp * (surf ? 1 : 0.75) * smoothstep(0, 0.08, f) * (1 - smoothstep(0.9, 1, f / Math.max(reach, 0.01)) * (surf ? 0 : 1));
        const d = surf ? 0.52 : 0.68;
        r = d; g = d * 0.93; b = d * 0.86;
        em = heat0 * 0.25 * (1 - fr);
      } else if (p.role === 3) {
        // base surge / dust skirt racing out behind the shock
        const R0 = Math.min(shockR * (0.55 + 0.4 * p.c), fx.capRadius * (1.4 + 0.8 * p.c));
        if (R0 < 3) continue;
        const lift = fx.capRadius * 0.12 * (0.2 + p.d) * smoothstep(0, 60, t);
        x = Math.cos(p.a) * R0; z = Math.sin(p.a) * R0; y = lift + 5;
        nx = Math.cos(p.a); nz = Math.sin(p.a); ny = 0.5;
        x += wx * shearT * 0.3; z += wz * shearT * 0.3;
        size = fx.capRadius * (0.16 + 0.12 * p.s) * (0.5 + 0.5 * smoothstep(0, 40, t));
        alpha = (0.22 + 0.15 * p.s) * (1 - smoothstep(300, 1500, t)) * smoothstep(0, 2, t) * (surf ? 1 : 0.55);
        r = 0.5; g = 0.44; b = 0.36;
      } else {
        // condensation collars / ice skirt
        const lifeA = smoothstep(fx.riseTau * 0.15, fx.riseTau * 0.4, t) * (1 - smoothstep(fx.riseTau * 1.2, fx.riseTau * 3, t));
        if (lifeA <= 0.001) continue;
        const Rr = Rc * (0.9 + 0.5 * p.c);
        x = Math.cos(p.a) * Rr; z = Math.sin(p.a) * Rr; y = Hc - Th * (0.4 + 0.25 * p.d);
        size = Rc * 0.18; alpha = 0.22 * lifeA; r = g = b = 0.95; nx = Math.cos(p.a); nz = Math.sin(p.a); ny = 0;
      }
      x += gx; z += gz;
      // shading: sun-facing billows lighter, undersides darker
      const lam = Math.max(0, nx * sunC.x + ny * sunC.y + nz * sunC.z);
      let occ = 1;
      if (p.role <= 1) { const ox = (x - gx) / Math.max(Rc, 1), oy = (y - Hc) / Math.max(Th, 1), oz = (z - gz) / Math.max(Rc, 1); occ = 0.55 + 0.45 * smoothstep(-0.9, 0.7, ox * sunC.x + oy * sunC.y * 1.6 + oz * sunC.z); }
      const sh = (amb + (night ? 0.12 : 0.85) * (0.3 + 0.7 * lam)) * occ;
      const k = i * 4;
      this.tmpP[k] = x; this.tmpP[k + 1] = y; this.tmpP[k + 2] = z; this.tmpP[k + 3] = size;
      this.tmpC[k] = r * sh * 1.4; this.tmpC[k + 1] = g * sh * 1.4; this.tmpC[k + 2] = b * sh * 1.4; this.tmpC[k + 3] = alpha;
      const ec = em * (nuclearLike ? 7 : 4);
      const tt = Math.min(1, em * 1.2);
      this.tmpE[k] = ec * 1.0; this.tmpE[k + 1] = ec * (0.25 + 0.6 * tt); this.tmpE[k + 2] = ec * (0.05 + 0.4 * tt * tt); this.tmpE[k + 3] = p.s;
      this.depth[i] = (x - camPos.x) * fwd.x + (y - camPos.y) * fwd.y + (z - camPos.z) * fwd.z;
      if (alpha > 0.002 && size > 0) this.order[cnt++] = i;
    }
    // bucket sort back-to-front
    const ord = this.order.subarray(0, cnt);
    if (cnt > 1) {
      let dmin = Infinity, dmax = -Infinity;
      for (let j = 0; j < cnt; j++) { const d = this.depth[ord[j]]; if (d < dmin) dmin = d; if (d > dmax) dmax = d; }
      const NB = 1024; const counts = new Uint32Array(NB + 1);
      const sc = (NB - 1) / Math.max(1e-6, dmax - dmin);
      for (let j = 0; j < cnt; j++) counts[NB - 1 - Math.floor((this.depth[ord[j]] - dmin) * sc)]++;
      let acc = 0; for (let k = 0; k < NB; k++) { const c = counts[k]; counts[k] = acc; acc += c; }
      const tmp = new Uint32Array(cnt);
      for (let j = 0; j < cnt; j++) { const b = NB - 1 - Math.floor((this.depth[ord[j]] - dmin) * sc); tmp[counts[b]++] = ord[j]; }
      ord.set(tmp);
    }
    const P = this.aP.array as Float32Array, C = this.aC.array as Float32Array, E = this.aE.array as Float32Array;
    for (let j = 0; j < cnt; j++) {
      const i = ord[j] * 4, o = j * 4;
      P[o] = this.tmpP[i]; P[o + 1] = this.tmpP[i + 1]; P[o + 2] = this.tmpP[i + 2]; P[o + 3] = this.tmpP[i + 3];
      C[o] = this.tmpC[i]; C[o + 1] = this.tmpC[i + 1]; C[o + 2] = this.tmpC[i + 2]; C[o + 3] = this.tmpC[i + 3];
      E[o] = this.tmpE[i]; E[o + 1] = this.tmpE[i + 1]; E[o + 2] = this.tmpE[i + 2]; E[o + 3] = this.tmpE[i + 3];
    }
    this.aP.needsUpdate = true; this.aC.needsUpdate = true; this.aE.needsUpdate = true;
    this.aP.clearUpdateRanges(); this.aP.addUpdateRange(0, cnt * 4);
    this.aC.clearUpdateRanges(); this.aC.addUpdateRange(0, cnt * 4);
    this.aE.clearUpdateRanges(); this.aE.addUpdateRange(0, cnt * 4);
    this.cloudG.instanceCount = cnt;
  }
}
