// Instanced vegetation. Trees are stripped and blown down by the blast wind, scorched by
// the thermal pulse, burn in the fires, and regrow; abandoned cities are recolonised by
// pioneer species and, over centuries, by mature forest.
import * as THREE from 'three';
import type { Engine } from './engine';
import type { City } from '../sim/city';
import type { Solution } from '../sim/solver';
import { mulberry32, hashStr } from '../core/util';
import { sampleRaster } from '../sim/city';

const PARS = /* glsl */ `
attribute float part; // 0 trunk, 1 crown
attribute vec4 tA; // x z h r
attribute vec4 tB; // kind seed appearYear growTau
attribute vec4 tC; // tHit blow scorch tBurn
uniform float uT; uniform float uYears; uniform float uActive; uniform float uRebuild; uniform vec2 uWind; uniform float uTime; uniform vec3 uGZ;
flat varying vec4 vTS; varying float vPart; flat varying float vKind; flat varying float vSeed;
vec3 gkTree(vec3 p, inout vec3 n){
  float t = uActive > 0.5 ? uT : -1.0;
  float Y = uActive > 0.5 ? uYears : 0.0;
  float kind = tB.x;
  float H = tA.z, R = tA.w;
  float appear = tB.z;
  float sc = 1.0;
  if (appear > 0.0) {
    // succession trees: only appear in abandoned, disturbed land
    if (uRebuild > 0.5 || Y < appear) return vec3(0.0, -9999.0, 0.0);
    sc = 1.0 - exp(-(Y - appear) / tB.w);
  }
  vec3 q = p;
  float crown = part;
  // shapes: 0 broadleaf, 1 conifer, 2 palm, 3 shrub
  if (crown > 0.5) {
    float yy = p.y; // 0..1 crown local
    if (kind > 0.5 && kind < 1.5) { q.xz *= (1.0 - yy) * 1.4; q.y = 0.25 + yy * 0.8; }
    else if (kind > 1.5 && kind < 2.5) { q.xz *= 1.6; q.y = 0.86 + yy * 0.16; }
    else if (kind > 2.5) { q.xz *= 1.0; q.y = yy * 0.9 + 0.05; }
    else { q.y = 0.38 + yy * 0.62; }
  } else {
    q.xz *= (kind > 1.5 && kind < 2.5) ? 0.6 : 1.0;
    if (kind > 2.5) q.y *= 0.2;
  }
  vec3 s = vec3(R, H, R) * sc;
  if (crown < 0.5) s.xz = vec2(max(0.12, H * 0.025)) * sc;
  vec3 lp = q * s;
  float burnt = 0.0, stripped = 0.0;
  // regrowth after destruction (crown regrows over years)
  float regrow = 1.0;
  bool destroyed = false;
  if (appear <= 0.0 && t > tC.x) {
    float blow = tC.y;
    if (blow > 5.0) {
      // blown down: rotate about the base, away from GZ
      float a = blow - 10.0;
      float u = clamp((t - tC.x) / 1.2, 0.0, 1.0);
      float th = 1.5 * (u * u * (3.0 - 2.0 * u)) + 0.08 * sin(u * 9.0) * (1.0 - u);
      vec2 d = vec2(cos(a), sin(a));
      float sx = dot(lp.xz, d);
      vec2 lat = lp.xz - sx * d;
      float s2 = sx * cos(th) + lp.y * sin(th);
      float y2 = -sx * sin(th) + lp.y * cos(th);
      lp = vec3(lat.x + d.x * s2, max(y2, 0.1), lat.y + d.y * s2);
      stripped = 1.0;
      destroyed = true;
    } else {
      // bending in the blast wind, then recovery
      float tt = t - tC.x;
      vec2 d = normalize(vec2(tA.x, tA.y) - uGZ.xz + 0.001);
      lp.xz += d * lp.y * 0.15 * tC.z * exp(-tt * 1.5) * sin(tt * 6.0);
    }
    if (t > tC.w) { burnt = clamp((t - tC.w) / 900.0, 0.0, 1.0); destroyed = true; }
    if (destroyed && crown > 0.5) {
      float years = max(0.0, Y - 0.5);
      regrow = 1.0 - exp(-years / (kind > 0.5 && kind < 1.5 ? 25.0 : 12.0));
      lp *= mix(1.0 - 0.85 * max(burnt, stripped * 0.7), 1.0, regrow);
    } else if (destroyed) {
      float years = max(0.0, Y - 1.0);
      regrow = 1.0 - exp(-years / 20.0);
      lp.y *= mix(1.0 - 0.4 * burnt, 1.0, regrow);
    }
  }
  // gentle sway
  lp.x += sin(uTime * 1.3 + tB.y * 30.0) * 0.04 * lp.y * crown * (1.0 - burnt);
  vTS = vec4(burnt, stripped, tC.z * step(tC.x, t), regrow);
  vPart = crown; vKind = kind; vSeed = tB.y;
  return vec3(tA.x, 0.0, tA.y) + lp;
}
`;

export class TreeLayer {
  mesh: THREE.Mesh | null = null;
  geo: THREE.InstancedBufferGeometry | null = null;
  mat: THREE.MeshStandardMaterial;
  depthMat: THREE.MeshDepthMaterial;
  private nBase = 0;
  private tC: THREE.InstancedBufferAttribute | null = null;

  constructor(private engine: Engine) {
    const U = engine.U;
    this.mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0, flatShading: false });
    this.mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>\n${PARS}`)
        .replace('#include <begin_vertex>', 'vec3 gkN0 = objectNormal; vec3 transformed = gkTree(position, gkN0);');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nflat varying vec4 vTS; varying float vPart; flat varying float vKind; flat varying float vSeed; uniform float uYears; uniform float uSnow;')
        .replace('#include <color_fragment>', `#include <color_fragment>
          vec3 leaf = vKind > 0.5 && vKind < 1.5 ? vec3(0.05, 0.11, 0.05) : vKind > 2.5 ? vec3(0.16, 0.18, 0.08) : vec3(0.09, 0.17, 0.05);
          leaf *= 0.75 + 0.5 * vSeed;
          vec3 bark = vec3(0.13, 0.09, 0.06);
          vec3 c = vPart > 0.5 ? leaf : bark;
          // thermal pulse scorches leaves brown
          c = mix(c, vec3(0.28, 0.17, 0.07), clamp(vTS.z, 0.0, 1.0) * vPart * (1.0 - vTS.w));
          c = mix(c, vec3(0.03, 0.025, 0.02), vTS.x * (1.0 - vTS.w));
          if (uSnow > 0.5 && vPart > 0.5) c = mix(c, vec3(0.8, 0.84, 0.9), 0.5);
          diffuseColor.rgb = c;
        `);
    };
    this.depthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    this.depthMat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>\n${PARS}`)
        .replace('#include <begin_vertex>', 'vec3 gkN0 = normal; vec3 transformed = gkTree(position, gkN0);');
    };
  }

  setCity(city: City, extraBudget: number) {
    if (this.mesh) { this.engine.scene.remove(this.mesh); this.geo?.dispose(); }
    const T = city.trees;
    // succession trees for abandoned urban land
    const rng = mulberry32(hashStr(city.def.id + 'succ'));
    const sx: number[] = [], sz: number[] = [], sy: number[] = [];
    let tries = 0;
    const R = city.buildRadius;
    const desert = city.def.biome === 'desert';
    while (sx.length < extraBudget && tries < extraBudget * 20) {
      tries++;
      const rr = R * Math.sqrt(rng()), a = rng() * Math.PI * 2;
      const x = Math.cos(a) * rr, n = Math.sin(a) * rr;
      if (sampleRaster(city.innerCPU, x, n, 0) > 0.3) continue;
      const u = sampleRaster(city.innerCPU, x, n, 1);
      if (u < 0.2 && rng() > 0.3) continue;
      if (desert && rng() > 0.15) continue;
      sx.push(x); sz.push(-n); sy.push(3 + Math.pow(rng(), 1.5) * 120);
    }
    const nS = sx.length;
    const n = T.n + nS;
    this.nBase = T.n;
    // geometry: trunk (cylinder) + crown (icosahedron), part attribute
    const trunk = new THREE.CylinderGeometry(0.7, 1, 1, 5, 1, true); trunk.translate(0, 0.5, 0);
    const crown = new THREE.IcosahedronGeometry(1, 1); crown.scale(1, 0.5, 1); crown.translate(0, 0.5, 0);
    const tp = trunk.index ? trunk.toNonIndexed() : trunk, cp = crown.index ? crown.toNonIndexed() : crown;
    const nv = tp.attributes.position.count + cp.attributes.position.count;
    const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), part = new Float32Array(nv);
    pos.set(tp.attributes.position.array as Float32Array, 0); nor.set(tp.attributes.normal.array as Float32Array, 0);
    pos.set(cp.attributes.position.array as Float32Array, tp.attributes.position.count * 3);
    nor.set(cp.attributes.normal.array as Float32Array, tp.attributes.position.count * 3);
    part.fill(1, tp.attributes.position.count);
    // jitter crown vertices for organic silhouettes
    for (let i = tp.attributes.position.count; i < nv; i++) {
      const h = Math.sin(pos[i * 3] * 41.3 + pos[i * 3 + 1] * 17.1 + pos[i * 3 + 2] * 29.7) * 43758.5;
      const j = 0.82 + (h - Math.floor(h)) * 0.3;
      pos[i * 3] *= j; pos[i * 3 + 2] *= j;
    }
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('part', new THREE.BufferAttribute(part, 1));
    const A = new Float32Array(n * 4), Bv = new Float32Array(n * 4), C = new Float32Array(n * 4);
    for (let i = 0; i < T.n; i++) {
      A[i * 4] = T.x[i]; A[i * 4 + 1] = T.z[i]; A[i * 4 + 2] = T.h[i]; A[i * 4 + 3] = T.r[i];
      Bv[i * 4] = T.kind[i]; Bv[i * 4 + 1] = T.seed[i]; Bv[i * 4 + 2] = 0; Bv[i * 4 + 3] = 1;
      C[i * 4] = 1e9; C[i * 4 + 3] = 1e9;
    }
    const biome = city.def.biome;
    for (let k = 0; k < nS; k++) {
      const i = T.n + k;
      const kind = biome === 'boreal' || biome === 'temperate_conifer' ? (rng() < 0.6 ? 1 : 0) : biome === 'desert' ? 3 : biome.startsWith('tropical') ? (rng() < 0.25 ? 2 : 0) : rng() < 0.15 ? 1 : 0;
      const h = kind === 3 ? 2 + rng() * 2 : 8 + rng() * 16;
      A[i * 4] = sx[k]; A[i * 4 + 1] = sz[k]; A[i * 4 + 2] = h; A[i * 4 + 3] = kind === 1 ? h * 0.22 : h * 0.38;
      Bv[i * 4] = kind; Bv[i * 4 + 1] = rng(); Bv[i * 4 + 2] = sy[k]; Bv[i * 4 + 3] = 8 + rng() * 30;
      C[i * 4] = 1e9; C[i * 4 + 3] = 1e9;
    }
    geo.setAttribute('tA', new THREE.InstancedBufferAttribute(A, 4));
    geo.setAttribute('tB', new THREE.InstancedBufferAttribute(Bv, 4));
    this.tC = new THREE.InstancedBufferAttribute(C, 4);
    geo.setAttribute('tC', this.tC);
    geo.instanceCount = n;
    this.geo = geo;
    const mesh = new THREE.Mesh(geo, this.mat);
    mesh.customDepthMaterial = this.depthMat;
    mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false;
    this.mesh = mesh;
    this.engine.scene.add(mesh);
  }

  setSolution(sol: Solution | null) {
    if (!this.tC) return;
    const C = this.tC.array as Float32Array;
    const nB = this.nBase;
    if (!sol) { for (let i = 0; i < C.length / 4; i++) { C[i * 4] = 1e9; C[i * 4 + 1] = 0; C[i * 4 + 2] = 0; C[i * 4 + 3] = 1e9; } }
    else C.set(sol.tree.subarray(0, nB * 4));
    this.tC.needsUpdate = true;
  }
}
