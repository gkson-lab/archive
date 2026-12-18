// Instanced buildings. Every building's fate (pancake collapse, toppling as an inverted
// pendulum, blast disintegration, vaporisation, partial collapse, fire, charring, decay,
// overgrowth or reconstruction) is evaluated on the GPU as a function of time from
// per-instance solver output. Shadows use the same transform via a patched depth material.
import * as THREE from 'three';
import type { Engine } from './engine';
import type { City } from '../sim/city';
import type { Solution } from '../sim/solver';
import { NOISE } from './glsl';

const XFORM = /* glsl */ `
attribute vec4 iA; // x z rot h
attribute vec4 iB; // w d taper type
attribute vec4 iC; // rgb seed
attribute vec4 iD; // tHit dmg mode seed2
attribute vec4 iE; // fallAngle f1 f2 tEnd
attribute vec4 iF; // tIgn burn scorch life
attribute vec4 iG; // heat rubbleH crack lean
uniform float uT; uniform float uYears; uniform vec3 uGZ; uniform float uRebuild; uniform float uActive;
float gkH1(float n){ return fract(sin(n) * 43758.5453); }
// three.js rotateY convention: local -> world offset
vec3 gkRotY(vec3 v, float c, float s){ return vec3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c); }
// returns world position; writes world normal and state (collapse, alive, mode, rebuilt)
vec3 gkXform(vec3 p, inout vec3 nrm, out vec4 st){
  float H = iA.w, W = iB.x, D = iB.y;
  float t = uActive > 0.5 ? uT : -1.0;
  float Y = uActive > 0.5 ? uYears : 0.0;
  float mode = iD.z, tHit = iD.x, dmg = iD.y;
  float cr = cos(iA.z), sr = sin(iA.z);
  float y01 = p.y;
  vec3 lp = vec3(p.x * W, p.y * H, p.z * D);
  lp.xz *= 1.0 - iB.z * y01;
  float collapse = 0.0;
  float rubbleH = iG.y;
  float alive = 1.0;
  vec2 bd = normalize(vec2(iA.x, iA.y) - uGZ.xz + vec2(0.001));
  vec3 wOff = vec3(0.0);
  bool worldFrame = false;
  float reb = (uRebuild > 0.5 && (dmg >= 0.5 || iF.x < t)) ? 3.0 + 14.0 * iC.w + 6.0 * iD.w : 1e9;
  if (Y > reb) {
    float g = clamp((Y - reb) / 1.6, 0.0, 1.0);
    lp.y *= max(g, 0.02);
    st = vec4(0.0, 1.0, 0.0, 1.0);
    nrm = gkRotY(nrm, cr, sr);
    return vec3(iA.x, 0.0, iA.y) + gkRotY(lp, cr, sr);
  }
  if (mode > 0.5 && t > tHit) {
    if (mode < 1.5 || (mode > 3.5 && mode < 4.5)) {
      // progressive (pancake) or partial collapse under gravity
      float a = max(iE.y, 1.0), loss = iE.z, tEnd = iE.w;
      float t0 = tEnd - sqrt(2.0 * loss / a);
      float tt = max(0.0, t - t0);
      float drop = min(loss, 0.5 * a * tt * tt);
      collapse = mode < 1.5 ? drop / max(loss, 0.01) : drop / max(H, 1.0);
      float corner = gkH1(dot(sign(p.xz), vec2(12.9, 78.2)) + iC.w * 91.0);
      float hTop = H - drop * (mode < 1.5 ? (0.9 + 0.2 * corner) : (0.55 + 0.9 * corner));
      lp.y = y01 * max(hTop, rubbleH * 0.6);
      lp.xz *= 1.0 + (mode < 1.5 ? 0.5 : 0.12) * collapse * (1.0 - y01) * (1.0 - y01);
      lp.x += (mode > 3.5 ? 0.07 : 0.025) * collapse * (iD.w - 0.5) * lp.y;
    } else if (mode < 2.5) {
      // toppling: inverted pendulum pivoting on the leeward edge, crushed on impact
      float om0 = iE.y, om = max(iE.z, 0.01), tEnd = iE.w;
      float th0 = iG.w;
      float tau = max(0.5, log(3.14159 / (th0 + om0 / om)) / om);
      float tt = clamp(t - (tEnd - tau), 0.0, tau);
      float th = th0 * cosh(om * tt) + (om0 / om) * sinh(om * tt);
      if (t >= tEnd) th = 1.5708 + 0.035;
      th = min(th, 1.61);
      vec2 fd = vec2(cos(iE.x), sin(iE.x));
      vec3 w = gkRotY(lp, cr, sr);
      vec3 wn = gkRotY(nrm, cr, sr);
      float halfW = 0.5 * max(W, D);
      float s = dot(w.xz, fd) - halfW;
      vec2 lat = w.xz - dot(w.xz, fd) * fd;
      float crush = mix(1.0, 0.38, smoothstep(tEnd, tEnd + 1.4, t));
      float c = cos(th), sn = sin(th);
      float s2 = s * c + w.y * sn;
      float y2 = max((-s * sn + w.y * c) * crush, -0.3);
      vec2 q2 = lat + (halfW + s2) * fd;
      lp = vec3(q2.x, y2, q2.y);
      float ns = dot(wn.xz, fd); vec2 nl = wn.xz - ns * fd;
      float ns2 = ns * c + wn.y * sn, ny2 = -ns * sn + wn.y * c;
      vec2 nq2 = nl + ns2 * fd;
      nrm = normalize(vec3(nq2.x, ny2, nq2.y));
      worldFrame = true;
      collapse = smoothstep(tEnd, tEnd + 1.5, t);
    } else if (mode < 3.5) {
      // disintegration: torn apart and swept downwind by the blast
      float dd = 0.18 + 0.004 * H;
      float u = clamp((t - tHit) / dd, 0.0, 1.0);
      wOff.xz += bd * u * (y01 * H * 0.55 + 4.0);
      lp.y = mix(lp.y, y01 * rubbleH * 0.35, u);
      lp.xz *= mix(1.0, 1.3, u);
      collapse = u;
    } else {
      // vaporised inside the fireball
      float u = clamp((t - tHit) / 0.08, 0.0, 1.0);
      lp *= 1.0 - u;
      alive = 1.0 - u;
      collapse = 1.0;
    }
  } else if (t > tHit && dmg > 0.0) {
    // survivors ring like tuning forks as the shock passes
    float tt = t - tHit;
    float amp = iG.z * 0.012 * H * exp(-tt * 2.5) * sin(tt * (18.0 - min(H, 200.0) * 0.06));
    wOff.xz += bd * amp * y01;
  }
  // abandonment: buildings fail one by one over decades and centuries
  float life = iF.w;
  if (life > 0.0 && uRebuild < 0.5 && Y > life && !worldFrame) {
    float u = clamp((Y - life) / (0.12 * life + 2.0), 0.0, 1.0);
    lp.y = mix(lp.y, y01 * max(rubbleH, 1.0), u);
    lp.xz *= 1.0 + 0.3 * u * (1.0 - y01);
    collapse = max(collapse, u);
  }
  st = vec4(collapse, alive, mode, 0.0);
  if (!worldFrame) { lp = gkRotY(lp, cr, sr); nrm = gkRotY(nrm, cr, sr); }
  return vec3(iA.x, 0.0, iA.y) + lp + wOff;
}
`;

const VERT_PARS = /* glsl */ `
${XFORM}
flat varying vec4 vC; flat varying vec4 vD; flat varying vec4 vF; flat varying vec4 vS; flat varying vec4 vB;
varying vec4 vFac; // along, height(m), roof, y01
varying vec3 vWN; varying vec3 vWP;
`;

const VERT_MAIN = /* glsl */ `
vec4 gkSt;
vec3 gkN = objectNormal;
vec3 gkP = gkXform(position, gkN, gkSt);
objectNormal = gkN;
vC = iC; vD = iD; vF = iF; vS = gkSt; vB = vec4(iB.xyz, iB.w);
float gkAlong = abs(normal.x) > 0.5 ? position.z * iB.y : position.x * iB.x;
vFac = vec4(gkAlong, position.y * iA.w, normal.y > 0.5 ? 1.0 : 0.0, position.y);
vWN = gkN; vWP = gkP;
`;

const FRAG_PARS = /* glsl */ `
flat varying vec4 vC; flat varying vec4 vD; flat varying vec4 vF; flat varying vec4 vS; flat varying vec4 vB;
varying vec4 vFac; varying vec3 vWN; varying vec3 vWP;
uniform float uT; uniform float uYears; uniform vec3 uGZ; uniform float uNight; uniform float uTime; uniform float uActive;
uniform float uRebuild; uniform float uBlackout; uniform float uPowerR; uniform float uSnow;
float gkRough = 0.85; float gkMetal = 0.0;
${NOISE}
`;

const FRAG_MAIN = /* glsl */ `
float t = uActive > 0.5 ? uT : -1.0;
float Y = uActive > 0.5 ? uYears : 0.0;
float type = vB.w;
float seed = vC.w;
bool rebuilt = vS.w > 0.5;
vec3 base = vC.rgb;
float roof = vFac.z;
float hM = vFac.y;
vec3 col = base;
vec3 em = vec3(0.0);
// facade pattern
float floorH = type < 0.5 ? 3.0 : (type > 4.5 && type < 5.5) ? 6.0 : 3.5;
float fl = floor(hM / floorH);
float fy = fract(hM / floorH);
float bayW = type > 3.5 && type < 4.5 ? 1.6 : 3.2;
float bx = floor(vFac.x / bayW);
float fx = fract(vFac.x / bayW);
float win = 0.0;
if (roof < 0.5 && type < 6.5) {
  if (type > 3.5 && type < 4.5) win = step(0.06, fx) * step(fx, 0.94) * step(0.1, fy) * step(fy, 0.92); // curtain wall
  else if (type > 4.5 && type < 5.5) win = step(0.55, fy) * step(fy, 0.8) * step(0.1, fx) * step(fx, 0.9) * 0.8;
  else if (type > 5.5) win = step(0.3, fx) * step(fx, 0.6) * step(0.35, fy) * step(fy, 0.7) * step(0.5, gkHash(vec2(bx, fl) + seed));
  else win = step(0.22, fx) * step(fx, 0.78) * step(0.3, fy) * step(fy, 0.82);
  if (hM < 3.2 && type > 0.5 && type < 4.5) win *= 0.6; // shop fronts
}
vec3 glass = type > 3.5 && type < 4.5 ? vec3(0.08, 0.12, 0.16) + base * 0.15 : vec3(0.05, 0.06, 0.07);
col = mix(col, glass, win * 0.85);
gkRough = mix(0.82, 0.12, win * (type > 3.5 && type < 4.5 ? 1.0 : 0.7));
gkMetal = win * (type > 3.5 && type < 4.5 ? 0.55 : 0.2);
// roofs
if (roof > 0.5) {
  vec3 rc = type < 0.5 || type == 1.0 ? mix(vec3(0.32, 0.12, 0.08), vec3(0.24, 0.24, 0.26), step(0.5, seed)) : vec3(0.34, 0.33, 0.32);
  if (type > 5.5 && type < 6.5) rc = vec3(0.42, 0.42, 0.44) * (0.6 + 0.6 * seed); // corrugated iron
  rc *= 0.8 + 0.4 * gkNoise(vWP.xz * 0.3);
  col = rc; gkRough = 0.9; gkMetal = type > 5.5 && type < 6.5 ? 0.5 : 0.0;
  win = 0.0;
}
// subtle weathering
col *= 0.9 + 0.18 * gkNoise(vec2(vFac.x * 0.25, hM * 0.25) + seed * 10.0);
col *= mix(0.78, 1.0, smoothstep(0.0, 6.0, hM)); // ground-level grime/AO
if (type > 7.5) { col = base * (0.85 + 0.2 * gkNoise(vec2(vFac.x, hM) * 0.5)); win = 0.0; gkRough = 0.6; }

float dmg = vD.y, mode = vD.z, tHit = vD.x;
float collapse = vS.x;
vec3 toGZ = normalize(uGZ - vWP + vec3(0.0, 1.0, 0.0));
// broken glass after the shock
if (!rebuilt && t > tHit && vB.x > 0.0) {
  float broken = clamp(dmg * 3.0 + step(0.01, dmg), 0.0, 1.0);
  col = mix(col, vec3(0.015), win * broken * step(gkHash(vec2(bx, fl) + seed * 3.0), broken));
  gkRough = mix(gkRough, 0.95, broken * win);
  gkMetal *= 1.0 - broken;
}
// thermal flash scorching of facades that faced the fireball
float scorch = vF.z;
if (!rebuilt && t > 0.0 && scorch > 0.0) {
  float facing = max(0.0, dot(normalize(vWN), toGZ));
  float s = scorch * facing * smoothstep(0.0, 0.3, t);
  col = mix(col, vec3(0.06, 0.05, 0.045), clamp(s * 1.2, 0.0, 0.85));
  em += vec3(1.0, 0.5, 0.15) * s * s * 3.0 * exp(-t * 2.0);
}
// fires: windows glow and flames lick out, then the shell is charred
float tI = vF.x, bd = vF.y;
if (!rebuilt && t > tI) {
  float u = (t - tI) / max(bd, 60.0);
  float burning = smoothstep(0.0, 0.05, u) * (1.0 - smoothstep(0.65, 1.0, u));
  float flick = 0.55 + 0.45 * gkNoise(vec2(bx * 1.7 + uTime * 3.0, fl * 1.3 - uTime * 4.0) + seed * 7.0);
  float spread = smoothstep(0.0, 0.25 + 0.3 * gkHash(vec2(fl, seed)), u - fl * 0.003);
  float lit = (win * 0.85 + 0.15) * spread * burning;
  em += vec3(1.0, 0.38, 0.07) * lit * flick * 7.0;
  col = mix(col, vec3(0.03, 0.025, 0.022), smoothstep(0.05, 0.7, u) * 0.9);
  gkRough = mix(gkRough, 1.0, smoothstep(0.05, 0.7, u)); gkMetal *= 1.0 - smoothstep(0.0, 0.3, u);
}
// collapse: dust and rubble
if (!rebuilt) {
  vec3 rub = mix(vec3(0.33, 0.31, 0.29), base * 0.6, 0.3) * (0.7 + 0.5 * gkNoise(vWP.xz * 0.7 + vWP.y));
  col = mix(col, rub, clamp(collapse * 1.2, 0.0, 1.0));
  // dusting everything behind the shock
  float dusty = t > tHit ? clamp(dmg * 1.5, 0.0, 0.5) * smoothstep(tHit, tHit + 8.0, t) : 0.0;
  col = mix(col, vec3(0.38, 0.36, 0.33), dusty * (1.0 - collapse));
  if (mode > 4.5) { float u = clamp((t - tHit) / 0.08, 0.0, 1.0); em += vec3(1.0, 0.9, 0.8) * (1.0 - u) * 40.0 * step(tHit, t); }
}
// night: lit windows until the power fails
if (uNight > 0.5 && roof < 0.5) {
  float r = length(vWP.xz - uGZ.xz);
  float power = 1.0;
  if (uActive > 0.5 && t > 0.0) { power = step(uPowerR, r) * (1.0 - uBlackout); if (Y > 0.05) power = 0.0; }
  if (rebuilt) power = 1.0;
  float on = step(0.58 - (type > 3.5 && type < 4.5 ? 0.15 : 0.0), gkHash(vec2(bx, fl) + seed * 13.0));
  vec3 lc = mix(vec3(1.0, 0.72, 0.42), vec3(0.85, 0.9, 1.0), step(3.5, type) * step(type, 4.5));
  em += lc * win * on * power * (1.0 - collapse) * 1.6;
}
// long-term: weathering, ivy, roof collapse, burial
if (!rebuilt && Y > 2.0 && uRebuild < 0.5) {
  float ivy = smoothstep(8.0, 70.0, Y) * smoothstep(0.75, 0.0, vFac.w + 0.25 * gkNoise(vec2(vFac.x, hM) * 0.2 + seed * 5.0) - smoothstep(30.0, 200.0, Y) * 0.6);
  col = mix(col, vec3(0.12, 0.2, 0.08) * (0.7 + 0.5 * gkNoise(vec2(vFac.x, hM) * 0.6)), ivy * 0.85);
  col = mix(col, col * vec3(0.8, 0.76, 0.7), smoothstep(5.0, 60.0, Y) * 0.5);
  float buried = smoothstep(30.0, 400.0, Y) * collapse;
  col = mix(col, vec3(0.14, 0.2, 0.1), buried);
  gkRough = mix(gkRough, 1.0, smoothstep(5.0, 30.0, Y));
}
if (rebuilt) { col = base * 1.05; }
if (uSnow > 0.5 && roof > 0.5 && (t < tI || t < 0.0)) col = mix(col, vec3(0.88, 0.9, 0.94), 0.85);
diffuseColor.rgb = col;
totalEmissiveRadiance += em;
`;

export class BuildingLayer {
  mesh: THREE.Mesh | null = null;
  private geo: THREE.InstancedBufferGeometry | null = null;
  private attrs: Record<string, THREE.InstancedBufferAttribute> = {};
  mat: THREE.MeshStandardMaterial;
  depthMat: THREE.MeshDepthMaterial;
  n = 0;

  constructor(private engine: Engine) {
    const U = engine.U;
    this.mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0 });
    this.mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>\n${VERT_PARS}`)
        .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${VERT_MAIN}`)
        .replace('#include <begin_vertex>', 'vec3 transformed = gkP;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\n${FRAG_PARS}`)
        .replace('#include <color_fragment>', `#include <color_fragment>\n${FRAG_MAIN}`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = gkRough;')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = gkMetal;');
    };
    this.depthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    this.depthMat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>\n${XFORM}`)
        .replace('#include <begin_vertex>', 'vec4 gkSt; vec3 gkN = normal; vec3 transformed = gkXform(position, gkN, gkSt);');
    };
  }

  setCity(city: City) {
    if (this.mesh) { this.engine.scene.remove(this.mesh); this.geo?.dispose(); }
    const B = city.buildings, n = B.n;
    this.n = n;
    const box = new THREE.BoxGeometry(1, 1, 1, 1, 3, 1);
    box.translate(0, 0.5, 0);
    // drop the bottom face (never visible)
    const idx = box.index!.array as ArrayLike<number>;
    const keep: number[] = [];
    const pos = box.attributes.position, nor = box.attributes.normal;
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i];
      if (nor.getY(a) < -0.5 && pos.getY(a) < 0.01) continue;
      keep.push(idx[i], idx[i + 1], idx[i + 2]);
    }
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', box.attributes.position);
    geo.setAttribute('normal', box.attributes.normal);
    geo.setAttribute('uv', box.attributes.uv);
    geo.setIndex(keep);
    const mk = (name: string) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4); a.setUsage(THREE.StaticDrawUsage); geo.setAttribute(name, a); this.attrs[name] = a; return a.array as Float32Array; };
    const A = mk('iA'), Bb = mk('iB'), C = mk('iC');
    const D = mk('iD'), E = mk('iE'), F = mk('iF'), G = mk('iG');
    for (let i = 0; i < n; i++) {
      A[i * 4] = B.x[i]; A[i * 4 + 1] = B.z[i]; A[i * 4 + 2] = B.rot[i]; A[i * 4 + 3] = B.h[i];
      Bb[i * 4] = B.w[i]; Bb[i * 4 + 1] = B.d[i]; Bb[i * 4 + 2] = B.taper[i]; Bb[i * 4 + 3] = B.type[i];
      const c = (v: number) => Math.pow(v / 255, 2.2);
      C[i * 4] = c(B.col[i * 3]); C[i * 4 + 1] = c(B.col[i * 3 + 1]); C[i * 4 + 2] = c(B.col[i * 3 + 2]);
      C[i * 4 + 3] = ((i * 2654435761) >>> 0) / 4294967296;
      D[i * 4] = 1e9; F[i * 4] = 1e9;
    }
    void D; void E; void F; void G;
    geo.instanceCount = n;
    this.geo = geo;
    const mesh = new THREE.Mesh(geo, this.mat);
    mesh.customDepthMaterial = this.depthMat;
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    this.mesh = mesh;
    this.engine.scene.add(mesh);
  }

  setSolution(sol: Solution | null) {
    if (!this.geo) return;
    const n = this.n;
    const D = this.attrs.iD.array as Float32Array, E = this.attrs.iE.array as Float32Array, F = this.attrs.iF.array as Float32Array, G = this.attrs.iG.array as Float32Array;
    if (!sol) {
      D.fill(0); E.fill(0); F.fill(0); G.fill(0);
      for (let i = 0; i < n; i++) { D[i * 4] = 1e9; F[i * 4] = 1e9; }
    } else {
      D.set(sol.bDmg.subarray(0, n * 4)); E.set(sol.bFall.subarray(0, n * 4));
      F.set(sol.bFire.subarray(0, n * 4)); G.set(sol.bMisc.subarray(0, n * 4));
    }
    for (const k of ['iD', 'iE', 'iF', 'iG']) this.attrs[k].needsUpdate = true;
  }
}
