// An openbot agent icon in semi-3D: a glossy rounded head with a dark glass face, glowing eyes, ear pods and a
// piece of gear that says what the agent does. Built from code, no 3D files. It follows the cursor with its eyes,
// blinks now and then, and can wink or wave.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import gsap from 'gsap';
import type { Finish, Gear, Look } from './agents';

const W = 2.0;
const H = 1.7;
const D = 1.46;
const FRONT = D / 2;

// ---------- textures ----------

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, srgb = true) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
}

let glowTex: THREE.Texture | null = null;
const glow = () =>
  (glowTex ??= canvasTex(128, 128, (g) => {
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255,255,255,0.9)');
    grad.addColorStop(0.25, 'rgba(255,255,255,0.35)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
  }));

let shadowTex: THREE.Texture | null = null;
const shadow = () =>
  (shadowTex ??= canvasTex(256, 64, (g) => {
    const grad = g.createRadialGradient(128, 32, 0, 128, 32, 128);
    grad.addColorStop(0, 'rgba(0,0,0,0.55)');
    grad.addColorStop(0.5, 'rgba(0,0,0,0.18)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.setTransform(1, 0, 0, 0.25, 0, 24);
    g.fillStyle = grad;
    g.fillRect(0, -100, 256, 400);
  }));

let speckleTex: THREE.Texture | null = null;
const speckle = () => {
  if (speckleTex) return speckleTex;
  speckleTex = canvasTex(
    512,
    512,
    (g) => {
      const img = g.createImageData(512, 512);
      const r = rng(7);
      for (let i = 0; i < img.data.length; i += 4) {
        const v = r() < 0.1 ? 8 : 120 + r() * 100;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
        img.data[i + 3] = 255;
      }
      g.putImageData(img, 0, 0);
    },
    false,
  );
  speckleTex.wrapS = speckleTex.wrapT = THREE.RepeatWrapping;
  speckleTex.repeat.set(2, 2);
  return speckleTex;
};

const discoCache = new Map<string, THREE.Texture>();
function disco(color: string) {
  let t = discoCache.get(color);
  if (t) return t;
  const base = new THREE.Color(color);
  t = canvasTex(512, 512, (g) => {
    const r = rng(3);
    g.fillStyle = '#222';
    g.fillRect(0, 0, 512, 512);
    const n = 16;
    const s = 512 / n;
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const k = 0.55 + r() * 0.65;
        const c = r() < 0.08 ? new THREE.Color('#ffffff') : base.clone().multiplyScalar(k);
        g.fillStyle = `#${c.getHexString()}`;
        g.fillRect(x * s + 2, y * s + 2, s - 4, s - 4);
      }
  });
  discoCache.set(color, t);
  return t;
}

let stripeTex: THREE.Texture | null = null;
const stripes = () => {
  if (stripeTex) return stripeTex;
  stripeTex = canvasTex(256, 256, (g) => {
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, 256, 256);
    g.fillStyle = '#ff4fae';
    for (let i = -256; i < 512; i += 64) {
      g.beginPath();
      g.moveTo(i, 0);
      g.lineTo(i + 32, 0);
      g.lineTo(i + 32 + 256, 256);
      g.lineTo(i + 256, 256);
      g.fill();
    }
  });
  stripeTex.wrapS = stripeTex.wrapT = THREE.RepeatWrapping;
  stripeTex.repeat.set(2, 1);
  return stripeTex;
};

// ---------- geometry, shared by every bot ----------

const G = {
  head: new RoundedBoxGeometry(W, H, D, 10, 0.56),
  face: new RoundedBoxGeometry(1.46, 0.98, 0.16, 8, 0.32),
  eye: new THREE.CapsuleGeometry(0.115, 0.2, 8, 20),
  eyeSquare: new RoundedBoxGeometry(0.28, 0.28, 0.06, 3, 0.04),
  pod: new THREE.CylinderGeometry(0.28, 0.28, 0.18, 48),
  podCap: new THREE.CylinderGeometry(0.17, 0.17, 0.2, 40),
  plane: new THREE.PlaneGeometry(1, 1),
  mouth: new THREE.TorusGeometry(0.14, 0.032, 10, 32, Math.PI),
  palm: new RoundedBoxGeometry(0.44, 0.48, 0.2, 4, 0.12),
  finger: new THREE.CapsuleGeometry(0.06, 0.14, 6, 12),
  wrist: new THREE.CylinderGeometry(0.1, 0.12, 0.2, 24),
  stalk: new THREE.CylinderGeometry(0.03, 0.035, 0.42, 16),
  ball: new THREE.SphereGeometry(0.095, 24, 16),
  sparkle: (() => {
    const s = new THREE.Shape();
    const p = 8;
    for (let i = 0; i <= p; i++) {
      const a = (i / p) * Math.PI * 2;
      const r = i % 2 ? 0.05 : 0.22;
      i ? s.lineTo(Math.cos(a) * r, Math.sin(a) * r) : s.moveTo(r, 0);
    }
    return new THREE.ShapeGeometry(s);
  })(),
};

// ---------- materials ----------

const FINISH: Record<Finish, (color: string) => THREE.MeshPhysicalMaterialParameters> = {
  gloss: () => ({ roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.04 }),
  porcelain: () => ({ roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.08, sheen: 0.6, sheenColor: new THREE.Color('#ffffff') }),
  chrome: () => ({ metalness: 1, roughness: 0.1 }),
  matte: () => ({ roughness: 0.82, clearcoat: 0 }),
  disco: (c) => ({ map: disco(c), color: '#ffffff', metalness: 0.85, roughness: 0.2, clearcoat: 0.5 }),
  satin: () => ({ roughness: 0.46, clearcoat: 0.4, clearcoatRoughness: 0.3 }),
  gold: () => ({ metalness: 1, roughness: 0.22, roughnessMap: speckle(), clearcoat: 0.6 }),
  glitter: () => ({ metalness: 0.45, roughness: 0.42, roughnessMap: speckle(), clearcoat: 1, clearcoatRoughness: 0.04 }),
};

function bodyParams(look: Look): THREE.MeshPhysicalMaterialParameters {
  return {
    color: look.body,
    map: null,
    roughnessMap: null,
    metalness: 0,
    sheen: 0,
    clearcoat: 0,
    clearcoatRoughness: 0.1,
    ...FINISH[look.finish](look.body),
  };
}

const glossy = (color: string, extra: THREE.MeshPhysicalMaterialParameters = {}) =>
  new THREE.MeshPhysicalMaterial({ color, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.05, ...extra });

// ---------- gear ----------

interface Mats {
  body: THREE.MeshPhysicalMaterial;
  accent: THREE.MeshPhysicalMaterial;
  dark: THREE.MeshPhysicalMaterial;
  eye: THREE.MeshBasicMaterial;
  glow: THREE.MeshBasicMaterial;
}
interface GearParts {
  group: THREE.Group;
  /** Parts that wobble on a spring when the head moves (antenna, tassel, pompom). */
  springs: THREE.Object3D[];
}

const TOP = H / 2;

function antenna(m: Mats, ballMat: THREE.Material = m.eye): GearParts {
  const group = new THREE.Group();
  const pivot = new THREE.Group();
  pivot.position.set(0, TOP - 0.04, -0.12);
  const stalk = new THREE.Mesh(G.stalk, m.dark);
  stalk.position.y = 0.2;
  const ball = new THREE.Mesh(G.ball, ballMat);
  ball.position.y = 0.44;
  const halo = new THREE.Mesh(G.plane, m.glow);
  halo.scale.setScalar(0.7);
  halo.position.y = 0.44;
  pivot.add(stalk, ball, halo);
  group.add(pivot);
  return { group, springs: [pivot] };
}

function buildGear(gear: Gear, m: Mats): GearParts {
  const group = new THREE.Group();
  const springs: THREE.Object3D[] = [];
  switch (gear) {
    case 'antenna':
      return antenna(m);
    case 'prototype': {
      const a = antenna(m);
      // A strip of tape across the brow.
      const tape = new THREE.Mesh(new RoundedBoxGeometry(0.9, 0.16, 0.05, 2, 0.02), glossy('#e9e4d4', { roughness: 0.7, clearcoat: 0 }));
      tape.position.set(-0.45, 0.62, FRONT + 0.005);
      tape.rotation.z = 0.35;
      a.group.add(tape);
      return a;
    }
    case 'headset': {
      const band = new THREE.Mesh(new THREE.TorusGeometry(1.12, 0.07, 16, 64, Math.PI), m.dark);
      band.position.y = 0.02;
      band.scale.y = 0.95;
      const mic = new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(-1.1, -0.08, 0.15), new THREE.Vector3(-1.02, -0.5, 0.55), new THREE.Vector3(-0.55, -0.62, FRONT + 0.12)]), 24, 0.03, 8),
        m.dark,
      );
      const tip = new THREE.Mesh(G.finger, m.accent);
      tip.position.set(-0.5, -0.62, FRONT + 0.12);
      tip.rotation.z = Math.PI / 2;
      group.add(band, mic, tip);
      break;
    }
    case 'hardhat': {
      const dome = new THREE.Mesh(new THREE.SphereGeometry(0.98, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2), m.accent);
      dome.scale.set(1.08, 0.62, 0.92);
      dome.position.set(0, TOP - 0.12, -0.02);
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(1.14, 1.16, 0.07, 64), m.accent);
      brim.scale.set(1, 1, 0.92);
      brim.position.set(0, TOP - 0.1, 0.08);
      const ridge = new THREE.Mesh(new RoundedBoxGeometry(0.16, 0.12, 1.5, 3, 0.05), m.accent);
      ridge.position.set(0, TOP + 0.47, -0.02);
      ridge.scale.z = 0.8;
      group.add(dome, brim, ridge);
      break;
    }
    case 'monocle': {
      const a = antenna(m);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.04, 16, 48), m.accent);
      ring.position.set(0.34, 0.06, FRONT + 0.16);
      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.24, 40), new THREE.MeshPhysicalMaterial({ color: '#ffffff', transmission: 0, transparent: true, opacity: 0.12, roughness: 0, clearcoat: 1 }));
      lens.position.copy(ring.position);
      const chain = new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(0.5, -0.18, FRONT + 0.12), new THREE.Vector3(0.82, -0.55, FRONT + 0.02), new THREE.Vector3(1.02, -0.38, 0.2)]), 24, 0.012, 6),
        m.accent,
      );
      a.group.add(ring, lens, chain);
      return a;
    }
    case 'beret': {
      const cap = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), m.accent);
      cap.scale.set(1.04, 0.26, 0.96);
      cap.position.set(-0.12, TOP + 0.08, -0.04);
      cap.rotation.z = 0.2;
      const stem = new THREE.Mesh(G.finger, m.accent);
      stem.position.set(-0.08, TOP + 0.33, -0.04);
      stem.scale.setScalar(0.7);
      group.add(cap, stem);
      springs.push(stem);
      break;
    }
    case 'partyhat': {
      const pivot = new THREE.Group();
      pivot.position.set(0.25, TOP - 0.05, -0.05);
      pivot.rotation.z = -0.22;
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.44, 0.95, 48, 1, true), glossy('#ffffff', { map: stripes() }));
      cone.position.y = 0.47;
      const pom = new THREE.Mesh(new THREE.SphereGeometry(0.13, 24, 16), glossy('#ffd23f', { roughness: 0.6, clearcoat: 0 }));
      pom.position.y = 0.98;
      pivot.add(cone, pom);
      group.add(pivot);
      springs.push(pivot);
      break;
    }
    case 'gradcap': {
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.74, 0.3, 48), m.accent);
      base.position.set(0, TOP + 0.06, -0.04);
      const board = new THREE.Mesh(new RoundedBoxGeometry(1.7, 0.07, 1.7, 2, 0.03), m.accent);
      board.position.set(0, TOP + 0.24, -0.04);
      board.rotation.y = Math.PI / 4;
      const button = new THREE.Mesh(G.ball, m.eye);
      button.position.set(0, TOP + 0.29, -0.04);
      button.scale.setScalar(0.7);
      const tassel = new THREE.Group();
      tassel.position.set(0, TOP + 0.29, -0.04);
      const cord = new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.5, 0.0, 0.3), new THREE.Vector3(0.72, -0.05, 0.48), new THREE.Vector3(0.74, -0.42, 0.5)]), 24, 0.018, 6),
        m.eye,
      );
      const end = new THREE.Mesh(G.finger, m.eye);
      end.position.set(0.74, -0.5, 0.5);
      tassel.add(cord, end);
      group.add(base, board, button, tassel);
      springs.push(tassel);
      break;
    }
    case 'crown': {
      const crownMat = glossy('#fff3c4', { metalness: 1, roughness: 0.18 });
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.7, 0.22, 48, 1, true), crownMat);
      ring.position.set(0, TOP + 0.06, -0.04);
      group.add(ring);
      // One gem per agent: the shared memory holds what each of them knows.
      const gems = ['#ffb547', '#2c5cff', '#3fd7ff', '#ff5a5f', '#ff4fae', '#ffe27a'];
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + Math.PI / 2;
        const spike = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.36, 24), crownMat);
        spike.position.set(Math.cos(a) * 0.66, TOP + 0.33, Math.sin(a) * 0.66 - 0.04);
        const gem = new THREE.Mesh(G.ball, new THREE.MeshBasicMaterial({ color: gems[i], toneMapped: false }));
        gem.scale.setScalar(0.75);
        gem.position.set(Math.cos(a) * 0.7, TOP + 0.05, Math.sin(a) * 0.7 - 0.04);
        group.add(spike, gem);
      }
      break;
    }
  }
  return { group, springs };
}

// ---------- the bot ----------

export type Greeting = 'wink' | 'wave';

export class Bot {
  readonly root = new THREE.Group();
  private readonly float = new THREE.Group();
  private readonly head = new THREE.Group();
  private readonly eyes = new THREE.Group();
  private readonly eyeL: THREE.Mesh;
  private readonly eyeR: THREE.Mesh;
  private readonly glowL: THREE.Mesh;
  private readonly glowR: THREE.Mesh;
  private readonly mouth: THREE.Mesh;
  private readonly hand = new THREE.Group();
  private readonly spark: THREE.Mesh;
  private readonly pods: THREE.Mesh[] = [];
  private gear: GearParts | null = null;
  private readonly m: Mats;
  private look: Look;
  private target = { x: 0, y: 0 };
  private spring = { a: 0, v: 0 };
  private lastYaw = 0;
  private nextBlink = 1 + Math.random() * 3;
  private busy = false;
  private readonly phase = Math.random() * 10;

  constructor(look: Look) {
    this.look = look;
    this.m = {
      body: new THREE.MeshPhysicalMaterial(bodyParams(look)),
      accent: glossy(look.accent),
      dark: glossy('#0d0f10', { roughness: 0.35 }),
      eye: new THREE.MeshBasicMaterial({ color: look.eyes, toneMapped: false }),
      glow: new THREE.MeshBasicMaterial({ color: look.eyes, map: glow(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, opacity: 0.9 }),
    };
    const { m } = this;

    const sh = new THREE.Mesh(G.plane, new THREE.MeshBasicMaterial({ map: shadow(), transparent: true, depthWrite: false }));
    sh.scale.set(2.7, 0.68, 1);
    sh.position.set(0, -H / 2 - 0.42, -0.2);
    this.root.add(sh, this.float);
    this.float.add(this.head);

    this.head.add(new THREE.Mesh(G.head, m.body));
    const face = new THREE.Mesh(G.face, new THREE.MeshPhysicalMaterial({ color: '#06080a', roughness: 0.06, metalness: 0.3, clearcoat: 1, clearcoatRoughness: 0.02, iridescence: 0.25, iridescenceIOR: 1.5 }));
    face.position.set(0, 0.02, FRONT - 0.04);
    this.head.add(face);

    const eyeGeo = look.square ? G.eyeSquare : G.eye;
    this.eyeL = new THREE.Mesh(eyeGeo, m.eye);
    this.eyeR = new THREE.Mesh(eyeGeo, m.eye);
    this.eyeL.position.set(-0.32, 0, 0);
    this.eyeR.position.set(0.32, 0, 0);
    this.glowL = new THREE.Mesh(G.plane, m.glow);
    this.glowR = new THREE.Mesh(G.plane, m.glow);
    this.glowL.scale.setScalar(0.95);
    this.glowR.scale.setScalar(0.95);
    this.glowL.position.set(-0.32, 0, -0.02);
    this.glowR.position.set(0.32, 0, -0.02);
    this.eyes.add(this.glowL, this.glowR, this.eyeL, this.eyeR);
    this.eyes.position.set(0, 0.06, FRONT + 0.11);
    this.head.add(this.eyes);

    this.mouth = new THREE.Mesh(G.mouth, m.eye);
    this.mouth.rotation.z = Math.PI;
    this.mouth.position.set(0, -0.26, FRONT + 0.1);
    this.mouth.scale.setScalar(0.001);
    this.head.add(this.mouth);

    for (const s of [-1, 1]) {
      const pod = new THREE.Mesh(G.pod, m.accent);
      pod.rotation.z = Math.PI / 2;
      pod.position.set(s * (W / 2 + 0.02), -0.02, 0);
      const cap = new THREE.Mesh(G.podCap, m.dark);
      cap.rotation.z = Math.PI / 2;
      cap.position.copy(pod.position);
      this.pods.push(pod);
      this.head.add(pod, cap);
    }

    // The hand, tucked away until it waves.
    const wrist = new THREE.Mesh(G.wrist, m.dark);
    wrist.position.y = 0.06;
    const palm = new THREE.Mesh(G.palm, m.accent);
    palm.position.y = 0.36;
    const thumb = new THREE.Mesh(G.finger, m.accent);
    thumb.position.set(-0.25, 0.3, 0.02);
    thumb.rotation.z = 0.9;
    this.hand.add(wrist, palm, thumb);
    this.hand.position.set(W / 2 + 0.3, -0.5, 0.35);
    this.hand.scale.setScalar(0.001);
    this.float.add(this.hand);

    this.spark = new THREE.Mesh(G.sparkle, new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false, transparent: true }));
    this.spark.position.set(-0.68, 0.42, FRONT + 0.14);
    this.spark.scale.setScalar(0.001);
    this.head.add(this.spark);

    this.setGear(look.gear);
  }

  private setGear(gear: Gear) {
    if (this.gear) this.head.remove(this.gear.group);
    this.gear = buildGear(gear, this.m);
    this.head.add(this.gear.group);
  }

  /** Changes colours, finish and gear in place (the agent builder uses this). */
  setLook(look: Look) {
    const prev = this.look;
    this.look = look;
    const p = bodyParams(look);
    this.m.body.setValues(p);
    this.m.body.needsUpdate = true;
    this.m.accent.color.set(look.accent);
    this.m.eye.color.set(look.eyes);
    this.m.glow.color.set(look.eyes);
    if (prev.gear !== look.gear) this.setGear(look.gear);
  }

  /** Where the cursor is, from -1 to 1 on each axis, relative to the bot. */
  lookAt(x: number, y: number) {
    this.target.x = Math.max(-1, Math.min(1, x));
    this.target.y = Math.max(-1, Math.min(1, y));
  }

  update(dt: number, t: number, still = false) {
    const k = still ? 1 : 1 - Math.exp(-dt * 6);
    this.float.position.y = still ? 0 : Math.sin((t + this.phase) * 1.6) * 0.05;
    this.head.rotation.y += (this.target.x * 0.42 - this.head.rotation.y) * k;
    this.head.rotation.x += (this.target.y * 0.24 - this.head.rotation.x) * k;
    this.eyes.position.x += (this.target.x * 0.08 - this.eyes.position.x) * k;
    this.eyes.position.y += (0.06 - this.target.y * 0.06 - this.eyes.position.y) * k;

    // Antenna, tassel and pompom ride a damped spring driven by how fast the head turns.
    if (!still && dt > 0) {
      const yawSpeed = (this.head.rotation.y - this.lastYaw) / dt;
      const s = this.spring;
      const acc = -60 * s.a - 7 * s.v - yawSpeed * 4;
      s.v += acc * dt;
      s.a += s.v * dt;
      s.a = Math.max(-0.6, Math.min(0.6, s.a));
      for (const o of this.gear?.springs ?? []) o.rotation.x = s.a * 0.6 + Math.sin((t + this.phase) * 2.2) * 0.03;
      for (const o of this.gear?.springs ?? []) o.rotation.z = (o.userData.z0 ??= o.rotation.z) + s.a;
    }
    this.lastYaw = this.head.rotation.y;

    if (!still && !this.busy) {
      this.nextBlink -= dt;
      if (this.nextBlink <= 0) {
        this.blink();
        this.nextBlink = 2.5 + Math.random() * 4;
      }
    }
  }

  blink() {
    gsap.to([this.eyeL.scale, this.eyeR.scale], { y: 0.12, duration: 0.07, yoyo: true, repeat: 1, ease: 'power2.in' });
  }

  wink() {
    if (this.busy) return;
    this.busy = true;
    const tl = gsap.timeline({ onComplete: () => void (this.busy = false) });
    tl.to(this.eyeL.scale, { y: 0.1, x: 1.15, duration: 0.09, ease: 'power2.in' })
      .to(this.glowL.scale, { y: 0.3, duration: 0.09 }, '<')
      .to(this.mouth.scale, { x: 1, y: 1, z: 1, duration: 0.3, ease: 'back.out(3)' }, '<')
      .to(this.head.rotation, { z: 0.14, duration: 0.3, ease: 'back.out(2)' }, '<')
      .to(this.spark.scale, { x: 1, y: 1, z: 1, duration: 0.25, ease: 'back.out(4)' }, '<0.05')
      .to(this.spark.rotation, { z: Math.PI / 2, duration: 0.6, ease: 'power2.out' }, '<')
      .to(this.spark.scale, { x: 0.001, y: 0.001, z: 0.001, duration: 0.2 }, '>-0.1')
      .to(this.eyeL.scale, { y: 1, x: 1, duration: 0.12, ease: 'power2.out' }, '+=0.25')
      .to(this.glowL.scale, { y: 0.95, duration: 0.12 }, '<')
      .to(this.head.rotation, { z: 0, duration: 0.5, ease: 'elastic.out(1, 0.5)' }, '<')
      .to(this.mouth.scale, { x: 0.001, y: 0.001, z: 0.001, duration: 0.2 }, '<0.1');
    this.spark.rotation.z = 0;
  }

  wave() {
    if (this.busy) return;
    this.busy = true;
    const h = this.hand;
    h.rotation.z = -0.9;
    const tl = gsap.timeline({ onComplete: () => void (this.busy = false) });
    tl.to(h.scale, { x: 1.3, y: 1.3, z: 1.3, duration: 0.35, ease: 'back.out(2.5)' })
      .to(h.rotation, { z: 0.05, duration: 0.35, ease: 'back.out(2)' }, '<')
      .to([this.eyeL.scale, this.eyeR.scale], { y: 0.45, duration: 0.15 }, '<')
      .to(this.mouth.scale, { x: 1.2, y: 1.2, z: 1, duration: 0.3, ease: 'back.out(3)' }, '<')
      .to(this.head.rotation, { z: -0.1, duration: 0.3 }, '<')
      .to(h.rotation, { z: -0.45, duration: 0.17, ease: 'sine.inOut', yoyo: true, repeat: 5 })
      .to(h.rotation, { z: -0.9, duration: 0.3, ease: 'power2.in' })
      .to(h.scale, { x: 0.001, y: 0.001, z: 0.001, duration: 0.25, ease: 'power2.in' }, '<0.1')
      .to([this.eyeL.scale, this.eyeR.scale], { y: 1, duration: 0.2 }, '<')
      .to(this.mouth.scale, { x: 0.001, y: 0.001, z: 0.001, duration: 0.2 }, '<')
      .to(this.head.rotation, { z: 0, duration: 0.5, ease: 'elastic.out(1, 0.5)' }, '<');
  }

  greet(kind: Greeting) {
    kind === 'wave' ? this.wave() : this.wink();
  }
}
