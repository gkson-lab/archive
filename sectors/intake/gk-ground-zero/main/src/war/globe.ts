// War Room globe: country map, cities, launch sites, ballistic arcs, interceptors,
// detonation flashes and the spreading soot veil.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { feature } from 'topojson-client';
import { FACTIONS } from './data';

export const R_EARTH_KM = 6371;
export function ll2v(lat: number, lon: number, r = 1): THREE.Vector3 {
  const phi = ((lon + 180) * Math.PI) / 180, th = (lat * Math.PI) / 180;
  return new THREE.Vector3(-Math.cos(phi) * Math.cos(th) * r, Math.sin(th) * r, Math.sin(phi) * Math.cos(th) * r);
}
export function v2ll(v: THREE.Vector3): [number, number] {
  const r = v.length();
  const lat = (Math.asin(v.y / r) * 180) / Math.PI;
  let lon = (Math.atan2(v.z, -v.x) * 180) / Math.PI - 180;
  if (lon < -180) lon += 360;
  return [lat, lon];
}
export function gcDistKm(a: [number, number], b: [number, number]) {
  const va = ll2v(a[0], a[1]), vb = ll2v(b[0], b[1]);
  return Math.acos(Math.min(1, Math.max(-1, va.dot(vb)))) * R_EARTH_KM;
}

export interface Place { name: string; country: string; a3: string; lat: number; lon: number; pop: number; capital: boolean; idx: number }

interface Arc { line: THREE.Line; pts: THREE.Vector3[]; t0: number; t1: number; head: number; color: THREE.Color; done: boolean; kind: string }

const GLOBE_V = /* glsl */ `
varying vec2 vUv; varying vec3 vN; varying vec3 vV;
void main(){ vUv = uv; vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }
`;
const GLOBE_F = /* glsl */ `
uniform sampler2D tBase; uniform sampler2D tFx; uniform float uSoot; uniform float uTime;
varying vec2 vUv; varying vec3 vN; varying vec3 vV;
void main(){
  vec3 base = texture2D(tBase, vUv).rgb;
  vec4 fx = texture2D(tFx, vUv);
  vec3 c = base;
  c = mix(c, vec3(0.02, 0.015, 0.012), fx.a * 0.85);
  c += fx.rgb * (0.7 + 0.3 * sin(uTime * 3.0 + vUv.x * 200.0));
  float mu = max(dot(vN, vV), 0.0);
  c *= 0.55 + 0.6 * pow(mu, 0.6);
  c = mix(c, c * vec3(0.55, 0.5, 0.45), uSoot * 0.8);
  gl_FragColor = vec4(c, 1.0);
}
`;
const ATM_V = /* glsl */ `
varying vec3 vN; varying vec3 vV;
void main(){ vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }
`;
const ATM_F = /* glsl */ `
uniform vec3 uCol; uniform float uSoot;
varying vec3 vN; varying vec3 vV;
void main(){
  float mu = dot(vN, vV);
  float a = pow(1.0 - abs(mu), 3.0);
  vec3 c = mix(uCol, vec3(0.35, 0.22, 0.15), uSoot);
  gl_FragColor = vec4(c * a * 1.6, a);
}
`;
const PT_V = /* glsl */ `
attribute float aSize; attribute vec3 aCol; attribute float aAlpha;
varying vec3 vCol; varying float vA;
void main(){ vCol = aCol; vA = aAlpha; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = aSize * (300.0 / -mv.z); gl_Position = projectionMatrix * mv; }
`;
const PT_F = /* glsl */ `
varying vec3 vCol; varying float vA;
void main(){ vec2 c = gl_PointCoord * 2.0 - 1.0; float r = dot(c, c); if (r > 1.0) discard; float a = exp(-r * 3.5) * vA; gl_FragColor = vec4(vCol * a, a); }
`;

export class Globe {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(42, 1, 0.01, 100);
  controls: OrbitControls;
  earth: THREE.Mesh;
  atm: THREE.Mesh;
  baseCanvas = document.createElement('canvas');
  fxCanvas = document.createElement('canvas');
  baseTex: THREE.CanvasTexture; fxTex: THREE.CanvasTexture;
  uniforms = { tBase: { value: null as any }, tFx: { value: null as any }, uSoot: { value: 0 }, uTime: { value: 0 } };
  places: Place[] = [];
  placePts: THREE.Points | null = null;
  sitePts: THREE.Points | null = null;
  private placeCol!: THREE.BufferAttribute; private placeSize!: THREE.BufferAttribute;
  arcs: Arc[] = [];
  heads: THREE.Points; private headPos: Float32Array; private headCol: Float32Array; private headSize: Float32Array; private headAlpha: Float32Array;
  flashes: { p: THREE.Vector3; t0: number; size: number; col: THREE.Color; dur: number }[] = [];
  flashPts: THREE.Points; private fPos: Float32Array; private fCol: Float32Array; private fSize: Float32Array; private fA: Float32Array;
  countries: any[] = [];
  owner: Map<number, string> = new Map();
  ready: Promise<void>;
  private dirtyFx = false;

  constructor(canvas: HTMLCanvasElement) {
    this.camera.position.set(0, 1.2, 3.2);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true; this.controls.enablePan = false;
    this.controls.minDistance = 1.25; this.controls.maxDistance = 8; this.controls.rotateSpeed = 0.5; this.controls.zoomSpeed = 0.8;
    this.controls.enabled = false;
    this.baseCanvas.width = 4096; this.baseCanvas.height = 2048;
    this.fxCanvas.width = 2048; this.fxCanvas.height = 1024;
    this.baseTex = new THREE.CanvasTexture(this.baseCanvas); this.baseTex.colorSpace = THREE.SRGBColorSpace; this.baseTex.anisotropy = 8;
    this.fxTex = new THREE.CanvasTexture(this.fxCanvas); this.fxTex.colorSpace = THREE.SRGBColorSpace;
    this.uniforms.tBase.value = this.baseTex; this.uniforms.tFx.value = this.fxTex;
    this.earth = new THREE.Mesh(new THREE.SphereGeometry(1, 160, 80), new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: GLOBE_V, fragmentShader: GLOBE_F }));
    this.scene.add(this.earth);
    this.atm = new THREE.Mesh(new THREE.SphereGeometry(1.035, 96, 48), new THREE.ShaderMaterial({ uniforms: { uCol: { value: new THREE.Color(0.25, 0.55, 1.0) }, uSoot: this.uniforms.uSoot }, vertexShader: ATM_V, fragmentShader: ATM_F, transparent: true, blending: THREE.AdditiveBlending, side: THREE.BackSide, depthWrite: false }));
    this.scene.add(this.atm);
    const amb = new THREE.AmbientLight(0xffffff, 1); this.scene.add(amb);
    this.scene.add(starfield());
    // missile heads
    const NH = 4096;
    this.headPos = new Float32Array(NH * 3); this.headCol = new Float32Array(NH * 3); this.headSize = new Float32Array(NH); this.headAlpha = new Float32Array(NH);
    this.heads = makePoints(this.headPos, this.headCol, this.headSize, this.headAlpha);
    this.scene.add(this.heads);
    const NF = 4096;
    this.fPos = new Float32Array(NF * 3); this.fCol = new Float32Array(NF * 3); this.fSize = new Float32Array(NF); this.fA = new Float32Array(NF);
    this.flashPts = makePoints(this.fPos, this.fCol, this.fSize, this.fA);
    this.scene.add(this.flashPts);
    this.ready = this.load();
  }

  private async load() {
    const [topo, places] = await Promise.all([fetch('./geo/countries-50m.json').then((r) => r.json()), fetch('./geo/places.json').then((r) => r.json())]);
    const fc = feature(topo, topo.objects.countries) as any;
    this.countries = fc.features;
    for (const f of FACTIONS) for (const iso of f.iso) this.owner.set(iso, f.id);
    this.places = (places as any[]).map((p, idx) => ({ name: p[0], country: p[1], a3: p[2], lat: p[3], lon: p[4], pop: p[5], capital: !!p[6], idx }));
    this.drawBase({});
    // place points
    const n = this.places.length;
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n), alpha = new Float32Array(n);
    this.places.forEach((p, i) => {
      const v = ll2v(p.lat, p.lon, 1.002); pos.set([v.x, v.y, v.z], i * 3);
      col.set([0.85, 0.9, 1.0], i * 3);
      size[i] = 0.004 + Math.log10(Math.max(p.pop, 1e5) / 1e5) * 0.006 + (p.capital ? 0.004 : 0);
      alpha[i] = 0.75;
    });
    this.placePts = makePoints(pos, col, size, alpha, false);
    this.placeCol = this.placePts.geometry.attributes.aCol as THREE.BufferAttribute;
    this.placeSize = this.placePts.geometry.attributes.aSize as THREE.BufferAttribute;
    this.scene.add(this.placePts);
    // sites
    const sites = FACTIONS.flatMap((f) => f.sites.map((s) => ({ ...s, f })));
    const sp = new Float32Array(sites.length * 3), sc = new Float32Array(sites.length * 3), ss = new Float32Array(sites.length), sa = new Float32Array(sites.length);
    sites.forEach((s, i) => { const v = ll2v(s.lat, s.lon, 1.003); sp.set([v.x, v.y, v.z], i * 3); const c = new THREE.Color(s.f.color); sc.set([c.r, c.g, c.b], i * 3); ss[i] = 0.012; sa[i] = 0.9; });
    this.sitePts = makePoints(sp, sc, ss, sa, false);
    this.scene.add(this.sitePts);
  }

  /** Repaint the political map; roles: factionId -> 'me' | 'ally' | 'enemy' | 'neutral' */
  drawBase(roles: Record<string, string>) {
    const W = this.baseCanvas.width, H = this.baseCanvas.height;
    const ctx = this.baseCanvas.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#06101c'); g.addColorStop(0.5, '#081624'); g.addColorStop(1, '#06101c');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    // graticule
    ctx.strokeStyle = 'rgba(90,140,200,0.12)'; ctx.lineWidth = 1;
    for (let lon = -180; lon <= 180; lon += 15) { const x = ((lon + 180) / 360) * W; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    for (let lat = -75; lat <= 75; lat += 15) { const y = ((90 - lat) / 180) * H; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
    const P = (lon: number, lat: number): [number, number] => [((lon + 180) / 360) * W, ((90 - lat) / 180) * H];
    const roleCol: Record<string, string> = { me: '#1d4f8f', ally: '#1d5f6a', enemy: '#7a2020', neutral: '#2a2f36' };
    for (const f of this.countries) {
      const fid = this.owner.get(+f.id);
      const role = fid ? roles[fid] || 'neutral' : 'none';
      ctx.fillStyle = role === 'none' ? '#1c2128' : roleCol[role] || '#2a2f36';
      if (fid && !Object.keys(roles).length) { ctx.fillStyle = shade(FACTIONS.find((x) => x.id === fid)!.color, 0.4); }
      ctx.strokeStyle = 'rgba(160,190,220,0.35)'; ctx.lineWidth = 1.2;
      const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
      for (const poly of polys) {
        ctx.beginPath();
        for (const ring of poly) {
          let prevX = 0;
          ring.forEach(([lon, lat]: number[], i: number) => {
            const [x, y] = P(lon, lat);
            if (i === 0 || Math.abs(x - prevX) > W / 2) ctx.moveTo(x, y); else ctx.lineTo(x, y);
            prevX = x;
          });
          ctx.closePath();
        }
        ctx.fill('evenodd'); ctx.stroke();
      }
    }
    this.baseTex.needsUpdate = true;
  }

  markCity(i: number, struck: number) {
    if (!this.placeCol) return;
    const c = struck > 0 ? [1, 0.35 + 0.3 * Math.max(0, 1 - struck), 0.1] : [0.85, 0.9, 1];
    this.placeCol.setXYZ(i, c[0], c[1], c[2]);
    if (struck > 0) this.placeSize.setX(i, Math.max(this.placeSize.getX(i), 0.014));
    this.placeCol.needsUpdate = true; this.placeSize.needsUpdate = true;
  }

  scorch(lat: number, lon: number, radiusKm: number, fallout: boolean, windDeg: number) {
    const ctx = this.fxCanvas.getContext('2d')!;
    const W = this.fxCanvas.width, H = this.fxCanvas.height;
    const x = ((lon + 180) / 360) * W, y = ((90 - lat) / 180) * H;
    const kx = W / 360 / Math.max(0.2, Math.cos((lat * Math.PI) / 180)) / 111, ky = H / 180 / 111;
    const rx = Math.max(1.5, radiusKm * kx), ry = Math.max(1.5, radiusKm * ky);
    ctx.save(); ctx.translate(x, y); ctx.scale(rx, ry);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, 'rgba(255,120,40,0.95)'); g.addColorStop(0.35, 'rgba(200,60,20,0.75)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 1, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    if (fallout) {
      ctx.save(); ctx.translate(x, y); ctx.rotate(((windDeg + 180 - 90) * Math.PI) / 180);
      const L = radiusKm * 25 * kx;
      const g2 = ctx.createLinearGradient(0, 0, L, 0);
      g2.addColorStop(0, 'rgba(170,80,255,0.55)'); g2.addColorStop(1, 'rgba(170,80,255,0)');
      ctx.fillStyle = g2; ctx.beginPath(); ctx.ellipse(L / 2, 0, L / 2, Math.max(1, ry * 2.2), 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
    this.dirtyFx = true;
  }
  clearFx() { const ctx = this.fxCanvas.getContext('2d')!; ctx.clearRect(0, 0, this.fxCanvas.width, this.fxCanvas.height); this.fxTex.needsUpdate = true; this.flashes = []; for (const a of this.arcs) { this.scene.remove(a.line); a.line.geometry.dispose(); } this.arcs = []; }

  addArc(from: [number, number], to: [number, number], t0: number, t1: number, apogeeKm: number, color: string, kind: string): Arc {
    const a = ll2v(from[0], from[1]), b = ll2v(to[0], to[1]);
    const ang = a.angleTo(b);
    const N = 96;
    const pts: THREE.Vector3[] = [];
    const ap = apogeeKm / R_EARTH_KM * Math.min(1, 0.35 + ang / 1.2);
    for (let i = 0; i <= N; i++) {
      const s = i / N;
      const v = slerp(a, b, ang, s);
      const h = kind === 'cruise' || kind === 'bomber' ? 0.004 : ap * Math.sin(Math.PI * s);
      pts.push(v.multiplyScalar(1 + h + 0.002));
    }
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    geo.setDrawRange(0, 0);
    const col = new THREE.Color(color);
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.scene.add(line);
    const arc: Arc = { line, pts, t0, t1, head: 0, color: col, done: false, kind };
    this.arcs.push(arc);
    return arc;
  }
  removeArc(arc: Arc) { this.scene.remove(arc.line); arc.line.geometry.dispose(); (arc.line.material as THREE.Material).dispose(); arc.done = true; }
  arcPos(arc: Arc, s: number): THREE.Vector3 {
    const f = Math.min(1, Math.max(0, s)) * (arc.pts.length - 1);
    const i = Math.floor(f), u = f - i;
    const p0 = arc.pts[i], p1 = arc.pts[Math.min(arc.pts.length - 1, i + 1)];
    return p0.clone().lerp(p1, u);
  }
  flash(lat: number, lon: number, size: number, color = '#fff2c0', dur = 4, t0 = 0) {
    this.flashes.push({ p: ll2v(lat, lon, 1.004), t0, size, col: new THREE.Color(color), dur });
  }

  update(t: number, dt: number) {
    this.uniforms.uTime.value += dt;
    this.controls.update(dt);
    // arcs
    let h = 0;
    for (const a of this.arcs) {
      if (a.done) continue;
      const s = (t - a.t0) / (a.t1 - a.t0);
      const n = a.pts.length;
      const cnt = Math.max(0, Math.min(n, Math.floor(s * (n - 1)) + 1));
      a.line.geometry.setDrawRange(0, cnt);
      (a.line.material as THREE.LineBasicMaterial).opacity = s > 1 ? Math.max(0, 0.85 - (s - 1) * 4) : 0.85;
      if (s >= 0 && s <= 1 && h < this.headSize.length) {
        const p = this.arcPos(a, s);
        this.headPos.set([p.x, p.y, p.z], h * 3);
        this.headCol.set([1, 0.9 * a.color.g + 0.3, 0.6 * a.color.b + 0.3], h * 3);
        this.headSize[h] = 0.02; this.headAlpha[h] = 1; h++;
      }
    }
    for (let i = h; i < this.headSize.length; i++) { if (this.headAlpha[i] === 0) break; this.headAlpha[i] = 0; }
    const hg = this.heads.geometry;
    (hg.attributes.position as THREE.BufferAttribute).needsUpdate = true; (hg.attributes.aCol as THREE.BufferAttribute).needsUpdate = true;
    (hg.attributes.aSize as THREE.BufferAttribute).needsUpdate = true; (hg.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
    hg.setDrawRange(0, Math.max(h, 1));
    // flashes
    let k = 0;
    this.flashes = this.flashes.filter((f) => t - f.t0 < f.dur * 6);
    for (const f of this.flashes) {
      if (k >= this.fSize.length) break;
      const age = t - f.t0;
      if (age < 0) continue;
      const u = age / f.dur;
      this.fPos.set([f.p.x, f.p.y, f.p.z], k * 3);
      const glow = Math.exp(-u * 2.2);
      this.fCol.set([f.col.r, f.col.g * (0.4 + 0.6 * glow), f.col.b * glow], k * 3);
      this.fSize[k] = f.size * (0.6 + 1.4 * Math.min(1, u * 3)) * (1 + u * 0.3);
      this.fA[k] = Math.min(1, 0.25 + glow * 1.4) * (1 - Math.min(1, u / 6));
      k++;
    }
    const fg = this.flashPts.geometry;
    for (const a of ['position', 'aCol', 'aSize', 'aAlpha']) (fg.attributes[a] as THREE.BufferAttribute).needsUpdate = true;
    fg.setDrawRange(0, Math.max(k, 1));
    if (k === 0) this.fA[0] = 0;
    if (this.dirtyFx) { this.fxTex.needsUpdate = true; this.dirtyFx = false; }
  }

  resize(w: number, h: number) { this.camera.aspect = w / Math.max(1, h); this.camera.updateProjectionMatrix(); }

  pick(ndc: THREE.Vector2): { lat: number; lon: number } | null {
    const ray = new THREE.Raycaster(); ray.setFromCamera(ndc, this.camera);
    const hit = ray.intersectObject(this.earth, false)[0];
    if (!hit) return null;
    const [lat, lon] = v2ll(hit.point);
    return { lat, lon };
  }
  lookAt(lat: number, lon: number, dist = 2.6) {
    const v = ll2v(lat, lon, dist);
    this.camera.position.copy(v);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }
}

function slerp(a: THREE.Vector3, b: THREE.Vector3, ang: number, s: number): THREE.Vector3 {
  if (ang < 1e-6) return a.clone();
  const sa = Math.sin(ang);
  return a.clone().multiplyScalar(Math.sin((1 - s) * ang) / sa).add(b.clone().multiplyScalar(Math.sin(s * ang) / sa));
}
function makePoints(pos: Float32Array, col: Float32Array, size: Float32Array, alpha: Float32Array, additive = true): THREE.Points {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('aCol', new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('aSize', new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1).setUsage(THREE.DynamicDrawUsage));
  const m = new THREE.ShaderMaterial({ vertexShader: PT_V, fragmentShader: PT_F, transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
  const p = new THREE.Points(g, m);
  p.frustumCulled = false;
  return p;
}
function starfield(): THREE.Points {
  const n = 3000, pos = new Float32Array(n * 3);
  let s = 3;
  const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let i = 0; i < n; i++) { const v = new THREE.Vector3(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1).normalize().multiplyScalar(40); pos.set([v.x, v.y, v.z], i * 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  return new THREE.Points(g, new THREE.PointsMaterial({ color: 0x8899bb, size: 1.2, sizeAttenuation: false }));
}
function shade(hex: string, k: number) { const c = new THREE.Color(hex); c.multiplyScalar(k); return '#' + c.getHexString(); }
