// Instanced debris: each fragment follows an analytic linear-drag ballistic trajectory
// (exact closed form), lands at a precomputed time, slides to rest under friction and is
// slowly buried by soil and vegetation over the following centuries.
import * as THREE from 'three';
import type { Engine } from './engine';
import type { Solution } from '../sim/solver';
import { NOISE } from './glsl';

const PARS = /* glsl */ `
attribute vec4 a0; attribute vec4 a1; attribute vec4 a2; attribute vec4 a3;
uniform float uT; uniform float uYears; uniform float uActive;
vec3 gkRot(vec3 v, vec3 k, float a){ float c = cos(a), s = sin(a); return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c); }
vec3 gkDeb(vec3 p, inout vec3 n, out vec4 st){
  float t = uActive > 0.5 ? uT : -1.0;
  st = vec4(0.0);
  if (t < a0.w) return vec3(0.0, -5000.0, 0.0);
  float k = a1.w;
  float tl = max(a2.w - a0.w, 0.01);
  float tau = min(t - a0.w, tl);
  float e = exp(-k * tau);
  vec3 v = a1.xyz;
  vec3 pos;
  pos.x = a0.x + v.x / k * (1.0 - e);
  pos.z = a0.z + v.z / k * (1.0 - e);
  pos.y = a0.y + ((v.y + 9.81 / k) / k) * (1.0 - e) - 9.81 / k * tau;
  float ts = t - a2.w;
  vec2 vh = v.xz * exp(-k * tl);
  float sp = length(vh);
  float rest = 0.0;
  if (ts > 0.0) {
    if (sp > 0.05) {
      float mu = 0.55, Ts = sp / (mu * 9.81);
      float u = min(ts, Ts);
      pos.xz += vh / sp * (sp * u - 0.5 * mu * 9.81 * u * u);
    }
    rest = 1.0;
  }
  pos.y = max(pos.y, a2.y * 0.35);
  vec3 axis = normalize(vec3(fract(a3.z * 13.7) - 0.5, fract(a3.z * 7.3) - 0.5, fract(a3.z * 3.1) - 0.5) + 0.001);
  float ang = a3.x * tau * 5.0 + a3.z * 6.28;
  float bury = smoothstep(15.0, 350.0, uYears) * step(0.5, uActive);
  vec3 sp3 = p * a2.xyz * (1.0 - 0.75 * bury);
  vec3 q = gkRot(sp3, axis, ang);
  n = gkRot(n, axis, ang);
  pos.y -= bury * a2.y * 0.4;
  st = vec4(a3.w, a3.y, bury, max(0.0, t - a0.w));
  return pos + q;
}
flat varying vec4 vSt; varying vec3 vDP; flat varying float vSeed;
`;

export class DebrisLayer {
  mesh: THREE.Mesh;
  geo: THREE.InstancedBufferGeometry;
  mat: THREE.MeshStandardMaterial;
  capacity = 0;

  constructor(private engine: Engine) {
    const U = engine.U;
    const box = new THREE.BoxGeometry(1, 1, 1);
    // irregular chunks
    const pos = box.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const h = Math.sin(x * 12.9 + y * 78.2 + z * 37.7) * 43758.5;
      const j = (h - Math.floor(h)) * 0.35;
      pos.setXYZ(i, x * (1 - j * 0.6), y * (1 + j * 0.3 - 0.15), z * (1 + j * 0.5 - 0.2));
    }
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.setAttribute('position', pos);
    this.geo.setAttribute('normal', box.attributes.normal);
    this.geo.setAttribute('uv', box.attributes.uv);
    this.geo.setIndex(box.index);
    this.geo.instanceCount = 0;
    this.mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0 });
    this.mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>\n${PARS}`)
        .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvec4 gkSt; vec3 gkN = objectNormal; vec3 gkP = gkDeb(position, gkN, gkSt); objectNormal = gkN; vSt = gkSt; vDP = position; vSeed = a3.z;')
        .replace('#include <begin_vertex>', 'vec3 transformed = gkP;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\nflat varying vec4 vSt; varying vec3 vDP; flat varying float vSeed; uniform float uYears; uniform float uT;\n${NOISE}`)
        .replace('#include <color_fragment>', `#include <color_fragment>
          float sh = vSt.y;
          vec3 c = mix(vec3(0.28, 0.27, 0.25), vec3(0.62, 0.6, 0.56), sh) * (0.75 + 0.5 * gkNoise(vDP.xy * 3.0 + vSeed * 40.0));
          c = mix(c, vec3(0.12, 0.1, 0.09), step(0.82, fract(vSeed * 91.0)) * 0.7); // charred/steel pieces
          c = mix(c, vec3(0.13, 0.2, 0.09) * (0.8 + 0.4 * gkNoise(vDP.xz * 2.0)), smoothstep(0.1, 0.8, vSt.z) * 0.9);
          diffuseColor.rgb = c;
          float heat = vSt.x * exp(-vSt.w / 9.0) * step(1.0, vSt.x);
          totalEmissiveRadiance += gkHeat(min(heat / 25.0, 0.85)) * min(heat, 25.0) * 0.4;
        `);
    };
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = false;
    engine.scene.add(this.mesh);
  }

  setSolution(sol: Solution | null) {
    const n = sol ? sol.debris.n : 0;
    this.geo.dispose();
    if (!sol || n === 0) { this.geo.instanceCount = 0; return; }
    const d = sol.debris;
    const set = (name: string, arr: Float32Array) => {
      const a = new THREE.InstancedBufferAttribute(arr.subarray(0, n * 4), 4);
      this.geo.setAttribute(name, a);
    };
    set('a0', d.a0); set('a1', d.a1); set('a2', d.a2); set('a3', d.a3);
    this.geo.instanceCount = n;
  }
}
