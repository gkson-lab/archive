// Billboard particle systems evaluated on the GPU as pure functions of time:
// blast-lofted dust, collapse dust clouds, and buoyant bent-over smoke plumes from fires.
import * as THREE from 'three';
import type { Engine } from './engine';
import type { Solution } from '../sim/solver';
import { FOG_FN } from './glsl';

export const PUFF_FRAG = /* glsl */ `
uniform sampler2D tPuff; uniform vec3 uFogColor; uniform float uFogDensity; uniform vec3 uSunView; uniform vec3 uSunCol; uniform vec3 uAmb;
varying vec2 vUv; varying vec4 vCol; varying vec4 vEm; varying vec3 vWP;
${FOG_FN}
void main(){
  vec2 c = vUv * 2.0 - 1.0;
  float r2 = dot(c, c);
  if (r2 > 1.0) discard;
  vec2 tuv = vUv * 0.45 + vec2(vEm.w, fract(vEm.w * 7.13));
  float n = texture2D(tPuff, tuv).r * 0.6 + texture2D(tPuff, tuv * 2.3 + 0.37).g * 0.4;
  float a = clamp((1.0 - r2) * (0.35 + 1.1 * n) - 0.12, 0.0, 1.0);
  a = a * a * (3.0 - 2.0 * a) * vCol.a;
  vec3 N = normalize(vec3(c.x + (n - 0.5) * 0.8, c.y + (n - 0.5) * 0.8, sqrt(max(0.05, 1.0 - r2))));
  float lam = max(dot(N, uSunView), 0.0);
  vec3 lit = vCol.rgb * (uAmb * (0.75 + 0.25 * N.y) + uSunCol * (0.25 + 0.75 * lam) * 0.55);
  vec3 col = lit + vEm.rgb * (0.6 + 0.6 * n);
  float f = gkFogFactor(vWP, cameraPosition, uFogDensity);
  col = mix(col, uFogColor, f);
  gl_FragColor = vec4(col * a, a * (1.0 - f * 0.4));
}
`;

export function puffMaterial(engine: Engine, puff: THREE.Texture, vert: string, extraUniforms: Record<string, THREE.IUniform> = {}) {
  const U = engine.U;
  const m = new THREE.ShaderMaterial({
    uniforms: {
      ...U, ...extraUniforms,
      tPuff: { value: puff },
      uFogColor: { value: engine.fogColor },
      uFogDensity: { value: 0 },
      uSunView: { value: new THREE.Vector3() },
    },
    vertexShader: vert,
    fragmentShader: PUFF_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
  return m;
}

export function quadGeometry(): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.instanceCount = 0;
  return g;
}

const COMMON_V = /* glsl */ `
uniform float uT; uniform float uActive; uniform vec2 uWind; uniform float uNight;
varying vec2 vUv; varying vec4 vCol; varying vec4 vEm; varying vec3 vWP;
void gkEmit(vec3 c, float size, vec4 col, vec4 em){
  vec4 mv = viewMatrix * vec4(c, 1.0);
  mv.xy += position.xy * size;
  gl_Position = projectionMatrix * mv;
  vUv = uv; vCol = col; vEm = em; vWP = c;
}
`;

const DUST_V = /* glsl */ `
attribute vec4 a0; attribute vec4 a1; attribute vec4 a2;
${COMMON_V}
void main(){
  float t = uActive > 0.5 ? uT : -1.0;
  float tau = t - a0.w;
  if (tau < 0.0 || tau > a1.w) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float kd = 0.12;
  vec2 h = a1.xy / kd * (1.0 - exp(-kd * tau)) + uWind * tau * 0.9;
  float y = a0.y + a1.z * 45.0 * (1.0 - exp(-tau / 45.0)) + a2.x * 0.3 * sqrt(tau / 20.0);
  vec3 c = vec3(a0.x + h.x, y, a0.z + h.y);
  float size = a2.x * (1.0 + 1.6 * sqrt(tau / 25.0));
  float alpha = a2.y * smoothstep(0.0, 1.2, tau) * (1.0 - smoothstep(a1.w * 0.45, a1.w, tau));
  vec3 col = vec3(0.5, 0.46, 0.41) * a2.z * 1.6;
  gkEmit(c, size, vec4(col, alpha), vec4(0.0, 0.0, 0.0, a2.w));
}
`;

const SMOKE_V = /* glsl */ `
attribute vec4 a0; attribute vec4 a1;
uniform float uFirestorm;
${COMMON_V}
void main(){
  float t = uActive > 0.5 ? uT : -1.0;
  float tI = a0.z, bd = a0.w;
  float P = a1.w;
  float since = t - tI;
  if (since < 0.0 || since > bd + P) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float phase = fract(since / P + a1.y);
  float tau = phase * P;
  float te = since - tau; // emission time relative to ignition
  if (te < 0.0 || te > bd) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float env = smoothstep(0.0, 240.0, te) * (1.0 - smoothstep(bd * 0.6, bd, te));
  float I = a1.x;
  float Hp = 500.0 + 3500.0 * I + uFirestorm * 7000.0 * I;
  float z = Hp * (1.0 - exp(-tau / (P * 0.45)));
  vec2 drift = uWind * tau * (0.25 + 0.75 * z / Hp) * (1.0 - uFirestorm * 0.5);
  vec2 jitter = (vec2(a1.y, a1.z) - 0.5) * (30.0 + z * 0.15);
  vec3 c = vec3(a0.x + drift.x + jitter.x, z + 8.0, a0.y + drift.y + jitter.y);
  float size = 22.0 + 0.32 * z + 50.0 * I;
  float alpha = env * smoothstep(0.0, 0.08, phase) * (1.0 - smoothstep(0.55, 1.0, phase)) * (0.25 + 0.35 * min(I, 1.5));
  float g = 0.07 + 0.12 * a1.z + 0.1 * smoothstep(0.0, Hp, z);
  vec3 col = vec3(g, g * 0.96, g * 0.92);
  float glow = env * exp(-z / 120.0) * (1.0 - smoothstep(0.0, 0.25, phase)) * (0.8 + uNight * 1.6);
  vec3 em = vec3(1.0, 0.36, 0.08) * glow * 1.5 * min(I + 0.3, 1.5);
  gkEmit(c, size, vec4(col, alpha), vec4(em, a1.z));
}
`;

export class ParticleLayers {
  dust: THREE.Mesh; smoke: THREE.Mesh;
  dustG = quadGeometry(); smokeG = quadGeometry();
  dustM: THREE.ShaderMaterial; smokeM: THREE.ShaderMaterial;

  constructor(private engine: Engine, puff: THREE.Texture) {
    this.dustM = puffMaterial(engine, puff, DUST_V);
    this.smokeM = puffMaterial(engine, puff, SMOKE_V, { uFirestorm: { value: 0 } });
    this.dust = new THREE.Mesh(this.dustG, this.dustM);
    this.smoke = new THREE.Mesh(this.smokeG, this.smokeM);
    for (const m of [this.dust, this.smoke]) { m.frustumCulled = false; m.renderOrder = 5; engine.scene.add(m); }
    this.smoke.renderOrder = 6;
  }

  setSolution(sol: Solution | null) {
    this.dustG.dispose(); this.smokeG.dispose();
    if (!sol) { this.dustG.instanceCount = 0; this.smokeG.instanceCount = 0; return; }
    const d = sol.dust, s = sol.smoke;
    this.dustG.setAttribute('a0', new THREE.InstancedBufferAttribute(d.a0.subarray(0, d.n * 4), 4));
    this.dustG.setAttribute('a1', new THREE.InstancedBufferAttribute(d.a1.subarray(0, d.n * 4), 4));
    this.dustG.setAttribute('a2', new THREE.InstancedBufferAttribute(d.a2.subarray(0, d.n * 4), 4));
    this.dustG.instanceCount = d.n;
    this.smokeG.setAttribute('a0', new THREE.InstancedBufferAttribute(s.a0.subarray(0, s.n * 4), 4));
    this.smokeG.setAttribute('a1', new THREE.InstancedBufferAttribute(s.a1.subarray(0, s.n * 4), 4));
    this.smokeG.instanceCount = s.n;
    this.smokeM.uniforms.uFirestorm.value = sol.fire.firestorm ? 1 : 0;
  }

  update() {
    const e = this.engine;
    const sv = e.U.uSunDir.value.clone().transformDirection(e.camera.matrixWorldInverse);
    const dens = (e.scene.fog as THREE.FogExp2).density;
    for (const m of [this.dustM, this.smokeM]) { m.uniforms.uSunView.value.copy(sv); m.uniforms.uFogDensity.value = dens; }
  }
}
