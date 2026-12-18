// Terrain: land/water/urban/road rasters composited in a patched PBR shader, with every
// ground-level effect (thermal scorch, fused fireball zone, shock-front dust, fires,
// fallout dose-rate overlay, effect rings, night lighting and multi-century regrowth).
import * as THREE from 'three';
import type { Engine } from './engine';
import type { City } from '../sim/city';
import type { Solution } from '../sim/solver';
import { INNER, OUTER } from '../sim/city';
import { NOISE } from './glsl';
import { Effects } from '../physics/effects';

const BIOMES: Record<string, [string, string, string]> = {
  // grass, forest, urban ground (sRGB)
  temperate_broadleaf: ['#56693a', '#2c4520', '#77746d'],
  temperate_conifer: ['#4f6438', '#203a22', '#74726c'],
  boreal: ['#5a6444', '#1f3522', '#76746e'],
  mediterranean: ['#8a8052', '#4a5a2c', '#8a8274'],
  grassland: ['#7f7d4c', '#4f5f30', '#807a6e'],
  savanna: ['#9a875a', '#5a6232', '#857a68'],
  desert: ['#b8a07a', '#a48c66', '#a39680'],
  tropical_rainforest: ['#3e6326', '#1e4316', '#77756c'],
  tropical_dry: ['#7a7442', '#3f5524', '#7d776a'],
  subtropical: ['#4f6a32', '#284a1c', '#78766e'],
  montane: ['#6a6a4c', '#30442a', '#78756e'],
};

export function detailTexture(): THREE.Texture {
  const N = 512;
  const data = new Uint8Array(N * N * 4);
  // tileable value-noise fbm in four channels with different seeds
  const lat = (s: number, g: number) => { const a = new Float32Array(g * g); let x = s; for (let i = 0; i < g * g; i++) { x = (x * 16807) % 2147483647; a[i] = x / 2147483647; } return a; };
  const chans = [0, 1, 2, 3].map((c) => [8, 16, 32, 64, 128].map((g, o) => ({ g, a: lat(17 + c * 101 + o * 13, g) })));
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    for (let c = 0; c < 4; c++) {
      let v = 0, amp = 0.5, tot = 0;
      for (const { g, a } of chans[c]) {
        const fx = (x / N) * g, fy = (y / N) * g;
        const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
        const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
        const i00 = a[(y0 % g) * g + (x0 % g)], i10 = a[(y0 % g) * g + ((x0 + 1) % g)];
        const i01 = a[((y0 + 1) % g) * g + (x0 % g)], i11 = a[((y0 + 1) % g) * g + ((x0 + 1) % g)];
        v += amp * (i00 + (i10 - i00) * sx + (i01 - i00) * sy + (i00 - i10 - i01 + i11) * sx * sy);
        tot += amp; amp *= 0.5;
      }
      data[(y * N + x) * 4 + c] = Math.round((v / tot) * 255);
    }
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

export class Ground {
  mesh: THREE.Mesh;
  crater: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  u: Record<string, THREE.IUniform>;
  private sol: Solution | null = null;
  ringsVisible = true;
  falloutVisible = true;

  constructor(private engine: Engine, detail: THREE.Texture) {
    const U = engine.U;
    const blank = new THREE.DataTexture(new Uint16Array(4), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType); blank.needsUpdate = true;
    this.u = {
      ...U,
      tInner: { value: null }, tOuter: { value: null }, tParks: { value: null }, tDetail: { value: detail },
      tFire: { value: blank }, tFall: { value: blank }, tFallO: { value: blank },
      uInnerHalf: { value: INNER }, uOuterHalf: { value: OUTER }, uFallHalf: { value: INNER }, uFallHalfO: { value: OUTER },
      uFireRect: { value: new THREE.Vector4(0, 0, 1, 0) },
      uLandA: { value: new THREE.Color() }, uLandB: { value: new THREE.Color() }, uUrbanC: { value: new THREE.Color() },
      uRad: { value: new THREE.Vector4() }, uRad2: { value: new THREE.Vector4() },
      uFallShow: { value: 1 }, uRingShow: { value: 1 },
      uRings: { value: new Array(12).fill(0) }, uRingCols: { value: new Array(12).fill(0).map(() => new THREE.Color()) }, uRingN: { value: 0 },
      uCraterScale: { value: 0 }, uShockA: { value: 0 }, uDesert: { value: 0 },
      uFallDecay: { value: 1 }, uPreview: { value: 0 },
    };
    this.mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.94, metalness: 0 });
    this.mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.u);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vGW;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\n${GROUND_PARS}\n${NOISE}`)
        .replace('#include <map_fragment>', GROUND_MAIN)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = gkRough;');
    };
    const geo = new THREE.PlaneGeometry(7e6, 7e6, 1, 1);
    geo.rotateX(-Math.PI / 2);
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1;
    engine.scene.add(this.mesh);

    // crater: lathe profile with raised lip
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i <= 40; i++) {
      const x = i / 40 * 2.2;
      let y: number;
      if (x < 1) y = -1 + x * x; // parabolic bowl, depth 1 at centre
      else y = 0.28 * Math.exp(-Math.pow((x - 1) / 0.35, 2)) * (x < 1.05 ? x : 1);
      if (x >= 1 && x < 1.08) y = Math.max(y, 0.28 * (x - 1) / 0.08 * 0 + 0.24);
      pts.push(new THREE.Vector2(Math.max(0.001, x), y));
    }
    const cg = new THREE.LatheGeometry(pts, 96);
    const cm = new THREE.MeshStandardMaterial({ color: 0x3a3029, roughness: 1, metalness: 0 });
    const cu = { uHot: { value: 0 } };
    cm.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, cu, { uTime: U.uTime });
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvP = position;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying vec3 vP; uniform float uHot; uniform float uTime;\n${NOISE}`)
        .replace('#include <map_fragment>', `
          float rr = length(vP.xz);
          float n = gkFbm(vP.xz * 9.0);
          diffuseColor.rgb = mix(vec3(0.09, 0.08, 0.07), vec3(0.24, 0.2, 0.16), n) * (rr > 1.0 ? 1.2 : 0.8);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.08, 0.06), smoothstep(0.6, 0.0, rr) * 0.6);
          totalEmissiveRadiance += gkHeat(uHot * (1.15 - rr * 0.5) * (0.7 + 0.6 * n)) * uHot * 6.0 * smoothstep(1.4, 0.2, rr);
        `);
    };
    (cm as any).gkU = cu;
    this.crater = new THREE.Mesh(cg, cm);
    this.crater.receiveShadow = true;
    this.crater.visible = false;
    engine.scene.add(this.crater);
  }

  setCity(city: City) {
    const mk = (c: HTMLCanvasElement, aniso = true) => {
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.NoColorSpace;
      t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
      t.anisotropy = aniso ? this.engine.renderer.capabilities.getMaxAnisotropy() : 1;
      t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
      return t;
    };
    (this.u.tInner.value as THREE.Texture | null)?.dispose();
    (this.u.tOuter.value as THREE.Texture | null)?.dispose();
    (this.u.tParks.value as THREE.Texture | null)?.dispose();
    this.u.tInner.value = mk(city.inner.canvas);
    this.u.tOuter.value = mk(city.outer.canvas);
    this.u.tParks.value = mk(city.parks.canvas, false);
    const b = BIOMES[city.def.biome] || BIOMES.temperate_broadleaf;
    (this.u.uLandA.value as THREE.Color).set(b[0]);
    (this.u.uLandB.value as THREE.Color).set(b[1]);
    (this.u.uUrbanC.value as THREE.Color).set(b[2]);
    this.u.uDesert.value = city.def.biome === 'desert' ? 1 : 0;
    this.setSolution(null);
  }

  setPreview(fx: Effects, gx: number, gz: number) {
    this.engine.U.uGZ.value.set(gx, fx.h, gz);
    this.u.uPreview.value = 1;
    this.setRings(fx);
  }
  private setRings(fx: Effects) {
    const radii = fx.radii().filter((r) => r.key !== 'emp').slice(0, 12);
    this.u.uRingN.value = radii.length;
    radii.forEach((r, i) => { (this.u.uRings.value as number[])[i] = r.r; (this.u.uRingCols.value as THREE.Color[])[i].set(r.color); });
  }

  setSolution(sol: Solution | null) {
    this.sol = sol;
    this.u.uPreview.value = 0;
    (this.u.tFire.value as THREE.Texture).dispose?.();
    (this.u.tFall.value as THREE.Texture).dispose?.();
    (this.u.tFallO.value as THREE.Texture).dispose?.();
    const blank = () => { const t = new THREE.DataTexture(new Uint16Array(4), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType); t.needsUpdate = true; return t; };
    if (!sol) {
      this.u.tFire.value = blank(); this.u.tFall.value = blank(); this.u.tFallO.value = blank();
      (this.u.uFireRect.value as THREE.Vector4).w = 0;
      this.crater.visible = false;
      return;
    }
    const fx = sol.fx;
    const H = THREE.DataUtils.toHalfFloat;
    // fire field (hours)
    const F = sol.fire, n = F.res;
    const fd = new Uint16Array(n * n * 4);
    for (let k = 0; k < n * n; k++) {
      const ti = F.tIgn[k];
      fd[k * 4] = H(ti < 1e8 ? ti / 3600 : 9000);
      fd[k * 4 + 1] = H(F.burn[k] / 3600);
      fd[k * 4 + 2] = H(F.fuel[k]);
      fd[k * 4 + 3] = H(1);
    }
    const ft = new THREE.DataTexture(fd, n, n, THREE.RGBAFormat, THREE.HalfFloatType);
    ft.magFilter = ft.minFilter = THREE.LinearFilter; ft.needsUpdate = true;
    this.u.tFire.value = ft;
    (this.u.uFireRect.value as THREE.Vector4).set(sol.gx - F.half, sol.gz - F.half, 2 * F.half, 1);
    const mkFall = (g: Solution['fallout']) => {
      const m = g.res;
      const d = new Uint16Array(m * m * 4);
      for (let k = 0; k < m * m; k++) {
        d[k * 4] = H(Math.log10(g.h1[k] + 1e-4));
        d[k * 4 + 1] = H(g.arr[k]);
        d[k * 4 + 2] = 0; d[k * 4 + 3] = H(1);
      }
      const t = new THREE.DataTexture(d, m, m, THREE.RGBAFormat, THREE.HalfFloatType);
      t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
      return t;
    };
    this.u.tFall.value = mkFall(sol.fallout);
    this.u.tFallO.value = mkFall(sol.falloutOuter);
    this.u.uFallHalf.value = sol.fallout.half; this.u.uFallHalfO.value = sol.falloutOuter.half;
    const fbR = fx.fireballTouches ? Math.sqrt(Math.max(0, fx.fireballMax ** 2 - fx.h ** 2)) : 0;
    const charR = fx.rangeForThermal(fx.burnThreshold(3) * 4);
    const scorchR = fx.rangeForThermal(fx.burnThreshold(2) * 1.2);
    (this.u.uRad.value as THREE.Vector4).set(fbR, fx.craterR, charR, scorchR);
    (this.u.uRad2.value as THREE.Vector4).set(fx.rangeForPsi(10), fx.rangeForPsi(2), fx.rangeForThermal(fx.ignitionThreshold()), Math.max(0.001, fx.tMaxThermal * 2));
    this.setRings(fx);
    // crater
    if (fx.craterR > 2) {
      this.crater.visible = true;
      this.crater.position.set(sol.gx, 0.05, sol.gz);
      this.crater.scale.set(fx.craterR, fx.craterDepth, fx.craterR);
    } else this.crater.visible = false;
  }

  update(t: number) {
    const sol = this.sol;
    this.u.uRingShow.value = this.ringsVisible ? 1 : 0;
    this.u.uFallShow.value = this.falloutVisible ? 1 : 0;
    if (!sol) return;
    const fx = sol.fx;
    const sR = fx.shockRadiusAt(Math.max(0, t));
    this.engine.U.uShockR.value = sR;
    this.u.uShockA.value = t > 0 ? Math.min(1, Math.log10(1 + fx.overpressure(Math.max(sR, 1))) * 0.6) : 0;
    if (this.crater.visible) {
      const tc = 0.4 + fx.craterR / 120;
      const s = Math.min(1, Math.max(0, t) / tc);
      const e = 1 - Math.pow(1 - s, 3);
      this.u.uCraterScale.value = e;
      this.crater.scale.set(fx.craterR * Math.max(0.001, e), fx.craterDepth * Math.max(0.001, e), fx.craterR * Math.max(0.001, e));
      this.crater.visible = t > 0;
      const hot = t > 0 ? Math.exp(-t / (20 + fx.craterR * 0.3)) * (fx.nuclear || fx.spec.kind === 'cosmic' ? 1 : 0.3) : 0;
      ((this.crater.material as any).gkU.uHot.value) = hot;
      if (t <= 0) this.crater.visible = false;
    }
  }
}

const GROUND_PARS = /* glsl */ `
varying vec3 vGW;
uniform sampler2D tInner; uniform sampler2D tOuter; uniform sampler2D tParks; uniform sampler2D tDetail;
uniform sampler2D tFire; uniform sampler2D tFall; uniform sampler2D tFallO;
uniform float uInnerHalf; uniform float uOuterHalf; uniform float uFallHalf; uniform float uFallHalfO;
uniform vec4 uFireRect;
uniform vec3 uLandA; uniform vec3 uLandB; uniform vec3 uUrbanC;
uniform vec4 uRad; uniform vec4 uRad2;
uniform float uFallShow; uniform float uRingShow;
uniform float uRings[12]; uniform vec3 uRingCols[12]; uniform int uRingN;
uniform float uCraterScale; uniform float uShockA; uniform float uDesert; uniform float uPreview;
uniform float uT; uniform float uYears; uniform vec3 uGZ; uniform float uNight; uniform float uRebuild; uniform float uActive;
uniform float uShockR; uniform float uTime; uniform float uSnow; uniform float uBlackout; uniform float uPowerR;
float gkRough = 0.94;
vec3 gkDoseColor(float lr){
  // lr = log10(rad/h)
  vec3 c = vec3(0.55, 0.85, 0.2);
  c = mix(c, vec3(1.0, 0.86, 0.15), smoothstep(-0.5, 0.5, lr));
  c = mix(c, vec3(1.0, 0.45, 0.08), smoothstep(0.5, 1.5, lr));
  c = mix(c, vec3(0.9, 0.08, 0.1), smoothstep(1.5, 2.5, lr));
  c = mix(c, vec3(0.55, 0.05, 0.6), smoothstep(2.5, 3.3, lr));
  return c;
}
`;

const GROUND_MAIN = /* glsl */ `
vec2 P = vGW.xz;
float north = -P.y;
vec2 uvI = vec2(P.x + uInnerHalf, north + uInnerHalf) / (2.0 * uInnerHalf);
vec2 uvO = vec2(P.x + uOuterHalf, north + uOuterHalf) / (2.0 * uOuterHalf);
vec4 rI = texture2D(tInner, uvI);
vec4 rO = texture2D(tOuter, uvO);
float edge = max(abs(P.x), abs(north));
float wI = 1.0 - smoothstep(uInnerHalf - 3000.0, uInnerHalf - 300.0, edge);
vec4 RR = mix(rO, rI, wI);
float water = smoothstep(0.42, 0.62, RR.r);
float urban = RR.g * (1.0 - water);
float road = RR.b * wI * (1.0 - water);
float park = texture2D(tParks, uvI).r * wI;
float n1 = texture2D(tDetail, P / 97.0).r;
float n2 = texture2D(tDetail, P / 1130.0).g;
float n3 = texture2D(tDetail, P / 9100.0).b;
float n4 = texture2D(tDetail, P / 23.0).a;
float n5 = texture2D(tDetail, P / 41000.0).r;
vec3 land = mix(uLandA, uLandB, smoothstep(0.38, 0.72, n2 * 0.55 + n3 * 0.55 + n5 * 0.3 - 0.2));
land *= 0.8 + 0.32 * n1;
land = mix(land, land * vec3(1.12, 1.02, 0.86), smoothstep(0.55, 0.8, n5) * 0.6);
vec3 urbanCol = uUrbanC * (0.78 + 0.38 * n1) * (0.9 + 0.2 * n4);
urbanCol = mix(urbanCol, land * 0.92, 0.28 * smoothstep(0.5, 0.8, n2));
vec3 roadCol = vec3(0.07, 0.07, 0.075) * (0.85 + 0.3 * n4);
vec3 parkCol = uLandA * vec3(0.92, 1.1, 0.86) * (0.82 + 0.3 * n1);
vec3 col = land;
col = mix(col, urbanCol, smoothstep(0.06, 0.55, urban));
col = mix(col, parkCol, park);
col = mix(col, roadCol, smoothstep(0.22, 0.65, road));
float deep = smoothstep(0.62, 1.0, RR.r);
vec3 waterCol = mix(vec3(0.035, 0.085, 0.1), vec3(0.012, 0.03, 0.055), deep) * (0.9 + 0.2 * n2);

float t = uT;
float Y = uYears;
float r = length(P - uGZ.xz);
float veg = (1.0 - smoothstep(0.1, 0.6, urban)) * (1.0 - water);
vec3 burnt = vec3(0.04, 0.036, 0.033);
float disturbed = 0.0;
float burnedMask = 0.0;
vec3 gkEm = vec3(0.0);

if (uActive > 0.5 && t > 0.0) {
  if (r < uRad.y * 0.965 * uCraterScale) discard;
  float flashOn = smoothstep(0.0, uRad2.w, t);
  float rr = r * (0.92 + 0.16 * n2);
  float charA = 1.0 - smoothstep(uRad.z * 0.85, uRad.z * 1.1, rr);
  float scA = 1.0 - smoothstep(uRad.w * 0.7, uRad.w * 1.15, rr);
  col = mix(col, col * vec3(0.62, 0.5, 0.38), scA * flashOn * 0.55 * (0.35 + veg));
  col = mix(col, burnt * (0.8 + 0.5 * n1), charA * flashOn * 0.8 * (0.45 + 0.55 * veg));
  disturbed = max(disturbed, charA * 0.8);
  float behind = 1.0 - smoothstep(uShockR - 30.0, uShockR, r);
  float dustA = (1.0 - smoothstep(uRad2.x * 0.7, uRad2.y, rr)) * behind;
  col = mix(col, vec3(0.34, 0.31, 0.28) * (0.75 + 0.45 * n4), dustA * 0.6 * (1.0 - water));
  disturbed = max(disturbed, dustA * 0.7);
  float fbA = 1.0 - smoothstep(uRad.x * 0.8, uRad.x * 1.04, rr);
  col = mix(col, vec3(0.045, 0.06, 0.045) * (0.7 + 0.6 * n4), fbA);
  disturbed = max(disturbed, fbA);
  gkEm += gkHeat(fbA * exp(-t / 25.0) * 0.8) * fbA * exp(-t / 25.0) * 3.0;
  // the shock front: a racing ring of lofted dust
  float sw = max(uShockR * 0.01, 6.0);
  float ring = exp(-pow((r - uShockR) / sw, 2.0));
  col = mix(col, vec3(0.6, 0.57, 0.52), ring * uShockA * 0.6 * (1.0 - water));
  col *= 1.0 - 0.35 * uShockA * exp(-pow((uShockR - r) / (sw * 5.0), 2.0)) * step(r, uShockR);
  if (uFireRect.w > 0.5) {
    vec2 fuv = (P + vec2(n2 - 0.5, n3 - 0.5) * 160.0 - uFireRect.xy) / uFireRect.z;
    if (fuv.x > 0.0 && fuv.y > 0.0 && fuv.x < 1.0 && fuv.y < 1.0) {
      vec4 F = texture2D(tFire, fuv);
      float th = t / 3600.0;
      if (F.r < 8000.0 && th > F.r) {
        float u = (th - F.r) / max(F.g, 0.05);
        float burning = smoothstep(0.0, 0.03, u) * (1.0 - smoothstep(0.55, 1.0, u));
        float fl = gkNoise(P / 14.0 + vec2(uTime * 1.9, -uTime * 1.4)) * gkNoise(P / 53.0 - uTime * 0.37);
        float spots = smoothstep(0.35, 0.7, gkNoise(P / 37.0 + 3.1) + n4 * 0.3);
        gkEm += vec3(1.0, 0.33, 0.05) * burning * (0.25 + 3.2 * fl * spots) * (0.35 + F.b) * 5.0;
        float ch = smoothstep(0.0, 0.45, u);
        col = mix(col, burnt * (0.7 + 0.6 * n1), ch * 0.85);
        gkEm += vec3(0.9, 0.2, 0.03) * ch * (1.0 - burning) * exp(-(u - 1.0) * 2.0) * 0.25 * spots * step(1.0, u);
        burnedMask = ch;
        disturbed = max(disturbed, ch);
      }
    }
  }
}

// --- long-term ecology: ash → pioneer grasses → shrubland → forest; abandoned cities rewild
if (uActive > 0.5 && Y > 0.01) {
  float g1 = smoothstep(0.25, 2.5, Y), g2 = smoothstep(4.0, 35.0, Y), g3 = smoothstep(25.0, 160.0, Y);
  vec3 pioneer = uLandA * vec3(1.15, 1.12, 0.8) * (0.85 + 0.3 * n1);
  vec3 scrub = mix(uLandA, uLandB, 0.4) * (0.8 + 0.35 * n4);
  vec3 forest = uLandB * (0.75 + 0.4 * n1);
  float desertK = uDesert > 0.5 ? 0.15 : 1.0;
  vec3 regrow = mix(col, pioneer, g1 * desertK);
  regrow = mix(regrow, scrub, g2 * desertK * smoothstep(0.3, 0.6, n2 + 0.2));
  regrow = mix(regrow, forest, g3 * desertK * smoothstep(0.35, 0.65, n2 + n4 * 0.3));
  col = mix(col, regrow, disturbed * (1.0 - water));
  if (uRebuild < 0.5) {
    float wild = smoothstep(5.0, 60.0, Y) * 0.55 + smoothstep(30.0, 250.0, Y) * 0.45;
    vec3 wildCol = mix(scrub, forest, smoothstep(40.0, 300.0, Y) * smoothstep(0.35, 0.65, n2 + n4 * 0.3));
    col = mix(col, wildCol, wild * desertK * smoothstep(0.05, 0.4, urban + road) * (0.55 + 0.45 * n2) * (1.0 - water));
    // in deserts the dunes reclaim instead
    col = mix(col, uLandA, wild * (1.0 - desertK) * smoothstep(0.05, 0.4, urban + road) * 0.8);
  }
}

if (uSnow > 0.5) col = mix(col, vec3(0.86, 0.89, 0.93) * (0.92 + 0.1 * n1), (1.0 - water) * (1.0 - road * 0.7) * (1.0 - burnedMask) * (1.0 - smoothstep(0.0, 1.0, disturbed) * step(0.0, t)) * 0.92);

col = mix(col, waterCol, water);
gkRough = mix(0.95 - 0.1 * n4, 0.06 + 0.06 * n2, water);

// --- fallout dose-rate overlay (log scale)
if (uActive > 0.5 && uFallShow > 0.5 && t > 0.0) {
  vec2 fu = (P + uFallHalf) / (2.0 * uFallHalf);
  vec2 fo = (P + uFallHalfO) / (2.0 * uFallHalfO);
  vec4 FO = (fu.x > 0.0 && fu.y > 0.0 && fu.x < 1.0 && fu.y < 1.0) ? texture2D(tFall, fu) : texture2D(tFallO, fo);
  float th = t / 3600.0;
  if (th > FO.g) {
    float lr = FO.r - 1.2 * log(max(th, 0.02)) / log(10.0);
    if (th > 4000.0) lr = FO.r - 1.2 * log(4000.0) / log(10.0) - (th - 4000.0) / (30.1 * 8766.0) * 0.30103;
    float a = smoothstep(-1.3, 0.2, lr) * 0.62;
    float arrive = smoothstep(FO.g, FO.g * 1.15 + 0.1, th);
    col = mix(col, gkDoseColor(lr), a * arrive);
    gkEm += gkDoseColor(lr) * a * arrive * 0.08 * (0.3 + uNight * 2.0);
  }
}

// --- effect rings
if ((uActive > 0.5 || uPreview > 0.5) && uRingShow > 0.5) {
  float fw = fwidth(r);
  for (int i = 0; i < 12; i++) {
    if (i >= uRingN) break;
    float rr = uRings[i];
    float d = abs(r - rr);
    float line = 1.0 - smoothstep(fw * 0.6, fw * 1.8, d);
    float dash = step(0.35, fract(atan(P.y - uGZ.z, P.x - uGZ.x) * rr / 600.0));
    gkEm += uRingCols[i] * line * (0.65 + 0.35 * dash) * (0.6 + uNight * 0.6);
    col = mix(col, uRingCols[i], line * 0.5);
  }
}

// --- city lights at night (grid fails behind the shock and cascades out)
if (uNight > 0.5) {
  float lit = (smoothstep(0.2, 0.6, road) * 0.9 + urban * 0.28 * smoothstep(0.45, 0.85, n4)) * (1.0 - water) * wI;
  float power = 1.0;
  if (uActive > 0.5 && t > 0.0) {
    power = step(uPowerR, r) * (1.0 - uBlackout);
    if (Y > 0.05) power = 0.0;
    if (uRebuild > 0.5 && Y > 4.0) power = 1.0;
  }
  gkEm += vec3(1.0, 0.6, 0.25) * lit * power * 0.42;
}

diffuseColor.rgb = col;
totalEmissiveRadiance += gkEm;
`;
