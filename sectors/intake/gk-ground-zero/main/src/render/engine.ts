// Renderer, camera, lighting, post-processing and the shared time uniforms that every
// shader reads. The scene is a pure function of simulation time, so this module owns `U`.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { clamp, lerp } from '../core/util';
import { FOG_FN } from './glsl';

// Replace three's distance fog with height-integrated atmospheric haze for every
// built-in material, so views from altitude stay clear while street level stays hazy.
THREE.ShaderChunk.fog_pars_vertex = `#ifdef USE_FOG\nvarying vec3 vFogW;\n#endif`;
THREE.ShaderChunk.fog_vertex = `#ifdef USE_FOG\nvFogW = transpose(mat3(viewMatrix)) * (mvPosition.xyz - viewMatrix[3].xyz);\n#endif`;
THREE.ShaderChunk.fog_pars_fragment = `#ifdef USE_FOG\nuniform vec3 fogColor;\nvarying vec3 vFogW;\n#ifdef FOG_EXP2\nuniform float fogDensity;\n#else\nuniform float fogNear;\nuniform float fogFar;\n#endif\n${FOG_FN}\n#endif`;
THREE.ShaderChunk.fog_fragment = `#ifdef USE_FOG\n#ifdef FOG_EXP2\nfloat fogFactor = gkFogFactor(vFogW, cameraPosition, fogDensity);\n#else\nfloat fogFactor = smoothstep(fogNear, fogFar, length(vFogW - cameraPosition));\n#endif\ngl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);\n#endif`;

export interface QualityPreset {
  name: string; buildings: number; trees: number; debris: number; dust: number; smoke: number; cloud: number;
  shadow: number; pixelRatio: number; msaa: number; bloom: boolean;
}
export const PRESETS: Record<string, QualityPreset> = {
  ultra: { name: 'Ultra', buildings: 160000, trees: 90000, debris: 260000, dust: 60000, smoke: 50000, cloud: 22000, shadow: 4096, pixelRatio: 2, msaa: 4, bloom: true },
  high: { name: 'High', buildings: 100000, trees: 60000, debris: 150000, dust: 36000, smoke: 30000, cloud: 14000, shadow: 4096, pixelRatio: 1.5, msaa: 4, bloom: true },
  medium: { name: 'Medium', buildings: 55000, trees: 30000, debris: 70000, dust: 18000, smoke: 16000, cloud: 8000, shadow: 2048, pixelRatio: 1, msaa: 2, bloom: true },
  low: { name: 'Low', buildings: 25000, trees: 12000, debris: 25000, dust: 8000, smoke: 7000, cloud: 4000, shadow: 1024, pixelRatio: 1, msaa: 0, bloom: false },
};

export function makeUniforms() {
  return {
    uT: { value: -1 },             // simulation time, s
    uYears: { value: 0 },          // t in years (precision-safe for long times)
    uGZ: { value: new THREE.Vector3(0, 0, 0) }, // x, burst height, z
    uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.3) },
    uSunCol: { value: new THREE.Color(1, 1, 1) },
    uAmb: { value: new THREE.Color(0.4, 0.45, 0.5) },
    uNight: { value: 0 },
    uWind: { value: new THREE.Vector2(3, 0) },  // m/s in world x,z
    uRebuild: { value: 0 },
    uActive: { value: 0 },        // 1 once a detonation has been solved
    uShockR: { value: 0 },
    uFlash: { value: 0 },
    uTime: { value: 0 },          // wall-clock for flicker
    uSnow: { value: 0 },
    uBlackout: { value: 0 },
    uPowerR: { value: 0 },
  };
}
export type Uniforms = ReturnType<typeof makeUniforms>;

const SKY_V = /* glsl */ `
varying vec3 vDir;
void main(){ vDir = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }
`;
const SKY_F = /* glsl */ `
uniform vec3 uHorizon; uniform vec3 uZenith; uniform vec3 uGround; uniform vec3 uSunDir; uniform vec3 uSunC;
uniform float uNight; uniform float uDark; uniform float uCamH;
varying vec3 vDir;
void main(){
  vec3 d = normalize(vDir);
  // the visible horizon dips below the horizontal as the camera climbs
  float dip = sqrt(max(0.0, 2.0 * uCamH / 6.371e6));
  float h = d.y + dip;
  vec3 col = mix(uHorizon, uZenith, pow(clamp(h / (1.0 + dip), 0.0, 1.0), 0.42));
  col = h < 0.0 ? mix(uHorizon, uGround, clamp(-h * 5.0, 0.0, 1.0)) : col;
  float mu = max(dot(d, uSunDir), 0.0);
  float sunUp = smoothstep(-0.05, 0.05, uSunDir.y);
  col += uSunC * sunUp * (pow(mu, 6.0) * 0.10 + pow(mu, 48.0) * 0.30 + smoothstep(0.99955, 0.99975, mu) * 30.0) * (1.0 - uNight);
  // smoke and dust from mass fires brown out the sky
  col = mix(col, vec3(0.20, 0.16, 0.13) * (0.4 + 0.6 * (1.0 - uNight)), uDark * (0.4 + 0.6 * smoothstep(-0.05, 0.4, h)));
  gl_FragColor = vec4(col, 1.0);
}
`;

/** Analytic gradient sky whose horizon colour is exactly the haze colour, so distant
 *  terrain fades seamlessly into the sky from street level to stratospheric views. */
class GKSky extends THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial> {
  constructor() {
    super(new THREE.SphereGeometry(1, 48, 24), new THREE.ShaderMaterial({
      uniforms: {
        uHorizon: { value: new THREE.Color() }, uZenith: { value: new THREE.Color() }, uGround: { value: new THREE.Color() },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunC: { value: new THREE.Color(1, 0.95, 0.85) },
        uNight: { value: 0 }, uDark: { value: 0 }, uCamH: { value: 0 },
      },
      vertexShader: SKY_V, fragmentShader: SKY_F, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
    }));
    this.frustumCulled = false;
  }
}

export class Engine {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  composer: EffectComposer;
  bloom: UnrealBloomPass;
  renderPass: RenderPass;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  flashLight: THREE.PointLight;
  sky: GKSky;
  /** 0–1 brown-out of the sky from smoke */
  skyDark = 0;
  /** sun azimuth in degrees (0 = due south in world +z, 90 = east); flipped for the southern hemisphere */
  sunAz = 20;
  stars: THREE.Points;
  U = makeUniforms();
  q: QualityPreset = PRESETS.high;
  private fly: { t0: number; dur: number; p0: THREE.Vector3; p1: THREE.Vector3; c0: THREE.Vector3; c1: THREE.Vector3 } | null = null;
  shake = 0;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private pmrem: THREE.PMREMGenerator;
  fogBase = 1 / 60000;
  extraFog = 0;
  fogColor = new THREE.Color(0.62, 0.7, 0.8);
  onBeforeRender: ((dt: number) => void) | null = null;
  overrideScene: THREE.Scene | null = null;
  overrideCamera: THREE.Camera | null = null;
  floatLinear: boolean;

  constructor(public canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.95;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.floatLinear = this.renderer.extensions.has('OES_texture_float_linear');
    this.pmrem = new THREE.PMREMGenerator(this.renderer);

    this.camera = new THREE.PerspectiveCamera(50, 1, 1, 1e6);
    this.camera.position.set(4000, 2600, 5200);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.zoomToCursor = true;
    this.controls.screenSpacePanning = false;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.015;
    this.controls.minDistance = 15;
    this.controls.maxDistance = 2.4e6;
    this.controls.zoomSpeed = 1.4;
    this.controls.target.set(0, 0, 0);

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.6;
    this.scene.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight(0xbfd8ff, 0x5a5040, 0.9);
    this.scene.add(this.hemi);
    this.flashLight = new THREE.PointLight(0xfff2d0, 0, 0, 1.2);
    this.scene.add(this.flashLight);

    this.sky = new GKSky();
    this.sky.renderOrder = -10;
    this.scene.add(this.sky);
    this.stars = makeStars();
    this.scene.add(this.stars);

    this.scene.fog = new THREE.FogExp2(this.fogColor.getHex(), this.fogBase);

    const rt = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.renderer, rt);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(this.renderPass);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), 0.55, 0.6, 1.05);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.setQuality('high');
    this.setTimeOfDay(false);
    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  setQuality(k: string) {
    this.q = PRESETS[k] || PRESETS.high;
    const pr = Math.min(window.devicePixelRatio || 1, this.q.pixelRatio);
    this.renderer.setPixelRatio(pr);
    this.composer.setPixelRatio(pr);
    (this.composer.renderTarget1 as THREE.WebGLRenderTarget).samples = this.q.msaa;
    (this.composer.renderTarget2 as THREE.WebGLRenderTarget).samples = this.q.msaa;
    this.bloom.enabled = this.q.bloom;
    const s = this.q.shadow;
    if (this.sun.shadow.mapSize.x !== s) {
      this.sun.shadow.mapSize.set(s, s);
      this.sun.shadow.map?.dispose();
      (this.sun.shadow as any).map = null;
    }
    this.resize();
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth, h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  /** Night/day lighting. Night = moonlit with sodium city glow. */
  setTimeOfDay(night: boolean) {
    const elev = night ? -14 : 38, az = this.sunAz;
    const phi = THREE.MathUtils.degToRad(90 - elev), th = THREE.MathUtils.degToRad(az);
    const dir = new THREE.Vector3().setFromSphericalCoords(1, phi, th);
    this.U.uNight.value = night ? 1 : 0;
    const ld = night ? new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - 40), THREE.MathUtils.degToRad(140)) : dir;
    this.U.uSunDir.value.copy(ld);
    if (night) {
      this.sun.color.setRGB(0.55, 0.65, 0.95); this.sun.intensity = 0.28;
      this.hemi.color.setRGB(0.25, 0.32, 0.55); this.hemi.groundColor.setRGB(0.12, 0.1, 0.09); this.hemi.intensity = 0.32;
      this.fogColor.setRGB(0.035, 0.045, 0.07);
      this.renderer.toneMappingExposure = 1.25;
      this.U.uSunCol.value.setRGB(0.25, 0.3, 0.45); this.U.uAmb.value.setRGB(0.05, 0.06, 0.09);
    } else {
      this.sun.color.setRGB(1, 0.95, 0.86); this.sun.intensity = 3.2;
      this.hemi.color.setRGB(0.72, 0.82, 1); this.hemi.groundColor.setRGB(0.36, 0.32, 0.26); this.hemi.intensity = 0.9;
      this.fogColor.setRGB(0.47, 0.57, 0.71);
      this.renderer.toneMappingExposure = 0.92;
      this.U.uSunCol.value.setRGB(1.6, 1.5, 1.35); this.U.uAmb.value.setRGB(0.42, 0.48, 0.56);
    }
    this.stars.visible = night;
    const su = this.sky.material.uniforms;
    su.uSunDir.value.copy(dir);
    su.uNight.value = night ? 1 : 0;
    su.uHorizon.value.copy(this.fogColor);
    if (night) { su.uZenith.value.setRGB(0.004, 0.006, 0.014); su.uGround.value.setRGB(0.02, 0.022, 0.03); }
    else { su.uZenith.value.setRGB(0.085, 0.2, 0.5); su.uGround.value.copy(this.fogColor).multiplyScalar(0.85); }
    (this.scene.fog as THREE.FogExp2).color.copy(this.fogColor);
    // environment map for reflections (water, glass)
    const envScene = new THREE.Scene();
    const sky2 = new GKSky(); sky2.scale.setScalar(100);
    for (const k of Object.keys(su)) { const v = (su as any)[k].value; (sky2.material.uniforms as any)[k].value = v && v.clone ? v.clone() : v; }
    envScene.add(sky2);
    this.envRT?.dispose();
    this.envRT = this.pmrem.fromScene(envScene, 0, 0.1, 1000);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = night ? 0.15 : 0.55;
  }

  flyTo(target: THREE.Vector3, dist: number, polarDeg = 55, azDeg?: number, dur = 2.2) {
    const az = azDeg != null ? THREE.MathUtils.degToRad(azDeg) : Math.atan2(this.camera.position.x - this.controls.target.x, this.camera.position.z - this.controls.target.z);
    const pol = THREE.MathUtils.degToRad(polarDeg);
    const p1 = new THREE.Vector3(
      target.x + dist * Math.sin(pol) * Math.sin(az),
      target.y + dist * Math.cos(pol),
      target.z + dist * Math.sin(pol) * Math.cos(az));
    this.fly = { t0: performance.now(), dur: dur * 1000, p0: this.camera.position.clone(), p1, c0: this.controls.target.clone(), c1: target.clone() };
  }

  cancelFly() { this.fly = null; }
  get flying() { return this.fly !== null; }

  frame(dt: number) {
    if (this.fly) {
      const u = clamp((performance.now() - this.fly.t0) / this.fly.dur, 0, 1);
      const e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
      // arc out in log-distance so long flights feel natural
      const d0 = this.fly.p0.distanceTo(this.fly.c0), d1 = this.fly.p1.distanceTo(this.fly.c1);
      const c = this.fly.c0.clone().lerp(this.fly.c1, e);
      const dir0 = this.fly.p0.clone().sub(this.fly.c0).normalize(), dir1 = this.fly.p1.clone().sub(this.fly.c1).normalize();
      const dir = dir0.lerp(dir1, e).normalize();
      const span = this.fly.c0.distanceTo(this.fly.c1);
      const d = Math.exp(lerp(Math.log(d0), Math.log(d1), e)) + Math.sin(Math.PI * e) * span * 0.35;
      this.camera.position.copy(c).addScaledVector(dir, d);
      this.controls.target.copy(c);
      if (u >= 1) this.fly = null;
    }
    this.controls.update(dt);
    const cam = this.camera;
    if (cam.position.y < 1.7) cam.position.y = 1.7;
    const tgt = this.controls.target;
    const dist = cam.position.distanceTo(tgt);
    const hgt = Math.max(1.7, cam.position.y);
    cam.near = clamp(Math.min(hgt, dist) * 0.04, 0.25, 800);
    cam.far = clamp(Math.max(dist, hgt) * 60, 120000, 3.5e7);
    cam.updateProjectionMatrix();
    // sky follows camera
    this.sky.position.copy(cam.position);
    this.sky.scale.setScalar(cam.far * 0.5);
    this.sky.material.uniforms.uCamH.value = hgt;
    this.sky.material.uniforms.uDark.value = this.skyDark;
    this.stars.position.copy(cam.position);
    this.stars.scale.setScalar(cam.far * 0.45);
    // fog density follows altitude so regional views stay clear
    const fog = this.scene.fog as THREE.FogExp2;
    fog.density = this.fogBase + this.extraFog;
    // shadow frustum follows focus
    const s = clamp(dist * 0.9, 220, 16000);
    const sc = this.sun.shadow.camera;
    sc.left = -s; sc.right = s; sc.top = s; sc.bottom = -s;
    sc.near = 10; sc.far = s * 6 + 4000;
    sc.updateProjectionMatrix();
    const sd = this.U.uSunDir.value;
    this.sun.position.set(tgt.x + sd.x * s * 2.5, sd.y * s * 2.5 + 200, tgt.z + sd.z * s * 2.5);
    this.sun.target.position.set(tgt.x, 0, tgt.z);
    this.sun.shadow.radius = 2;

    this.onBeforeRender?.(dt);

    // camera shake from the passing shock
    let sx = 0, sy = 0;
    if (this.shake > 0.001) {
      const tt = performance.now() * 0.001;
      sx = (Math.sin(tt * 53.1) + Math.sin(tt * 31.7) * 0.6) * this.shake;
      sy = (Math.sin(tt * 47.3) + Math.sin(tt * 27.9) * 0.6) * this.shake;
      cam.position.x += sx; cam.position.y += sy;
      cam.updateMatrixWorld();
    }
    if (this.overrideScene && this.overrideCamera) {
      this.renderPass.scene = this.overrideScene; this.renderPass.camera = this.overrideCamera;
    } else { this.renderPass.scene = this.scene; this.renderPass.camera = this.camera; }
    this.composer.render(dt);
    if (sx || sy) { cam.position.x -= sx; cam.position.y -= sy; }
  }

  /** Ground-plane point under a screen position (NDC). */
  pickGround(ndcX: number, ndcY: number): THREE.Vector3 | null {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const p = new THREE.Vector3();
    const hit = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), p);
    return hit ? p : null;
  }
}

function makeStars(): THREE.Points {
  const n = 4000;
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
  let s = 7;
  const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let i = 0; i < n; i++) {
    const u = r() * 2 - 1, a = r() * Math.PI * 2;
    const y = Math.abs(u) * 0.98 + 0.02, rr = Math.sqrt(1 - y * y);
    pos[i * 3] = Math.cos(a) * rr; pos[i * 3 + 1] = y; pos[i * 3 + 2] = Math.sin(a) * rr;
    const b = 0.4 + Math.pow(r(), 6) * 2.5;
    col[i * 3] = b; col[i * 3 + 1] = b * (0.9 + r() * 0.1); col[i * 3 + 2] = b * (0.95 + r() * 0.15);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const m = new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, fog: false, depthWrite: false, transparent: true });
  const p = new THREE.Points(g, m);
  p.renderOrder = -9;
  p.frustumCulled = false;
  return p;
}
