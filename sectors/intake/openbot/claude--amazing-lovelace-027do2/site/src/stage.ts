// One WebGL canvas, fixed over the page, that draws every bot icon into its own spot. Any element with
// data-bot="<agent id>" becomes a place a bot lives; the canvas draws it there each frame (a viewport and scissor per
// element), so a dozen bots cost one WebGL context. Bots greet you with a wink or a wave as you scroll down to them.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Bot, type Greeting } from './bot';
import { byId, MASCOT, type Look } from './agents';

interface View {
  el: HTMLElement;
  bot: Bot;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  rim: THREE.DirectionalLight;
  clip: HTMLElement | null;
  greeting: Greeting | null;
  lastGreet: number;
}

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  private readonly views = new Map<HTMLElement, View>();
  private readonly env: THREE.Texture;
  private pointer = { x: 0, y: 0, active: false };
  private greetIndex = 0;
  private lastY = scrollY;
  private down = false;
  private readonly seen: IntersectionObserver;
  paused = false;

  constructor(
    canvas: HTMLCanvasElement,
    private readonly reduced: boolean,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.autoClear = false;
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.env = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    pm.dispose();
    this.resize();
    addEventListener('resize', () => this.resize());
    addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      this.pointer = { x: e.clientX, y: e.clientY, active: true };
    });
    document.addEventListener('pointerleave', () => (this.pointer.active = false));
    // On the way down, each bot says hello as it comes into view. Watching visibility (not scroll positions) means
    // bots in the sideways-scrolling hall greet you as they slide in, too.
    addEventListener(
      'scroll',
      () => {
        const y = scrollY;
        if (Math.abs(y - this.lastY) > 1) this.down = y > this.lastY;
        this.lastY = y;
      },
      { passive: true },
    );
    this.seen = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const v = this.views.get(e.target as HTMLElement);
          if (v?.greeting && e.isIntersecting && e.intersectionRatio >= 0.55 && this.down) this.greet(v, v.greeting);
        }
      },
      { threshold: [0, 0.55, 0.9] },
    );
  }

  private resize() {
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setSize(innerWidth, innerHeight, false);
  }

  /** Finds every [data-bot] element under root and gives it a bot. */
  scan(root: ParentNode = document) {
    root.querySelectorAll<HTMLElement>('[data-bot]').forEach((el) => this.add(el));
    for (const el of [...this.views.keys()]) if (!el.isConnected) this.remove(el);
  }

  add(el: HTMLElement, look?: Look): Bot {
    const existing = this.views.get(el);
    if (existing) return existing.bot;
    const agent = byId(el.dataset.bot ?? '') ?? MASCOT;
    const l = look ?? agent.look;
    const bot = new Bot(l);
    const scene = new THREE.Scene();
    scene.environment = this.env;
    const key = new THREE.DirectionalLight('#ffffff', 2.1);
    key.position.set(3, 4, 6);
    const rim = new THREE.DirectionalLight(l.eyes, 1.6);
    rim.position.set(-5, 3, -4);
    const fill = new THREE.DirectionalLight('#ffd2a6', 0.5);
    fill.position.set(-4, -2, 5);
    scene.add(key, rim, fill, bot.root);
    const camera = new THREE.PerspectiveCamera(24, 1, 0.1, 50);
    const zoom = Number(el.dataset.zoom ?? 1);
    camera.position.set(0, 0.25, 10.5 / zoom);
    camera.lookAt(0, 0.12, 0);

    // A wink or a wave, taking turns down the page, unless the element asks for one (or for none).
    const asked = el.dataset.greet;
    const greeting: Greeting | null = this.reduced || asked === 'none' ? null : asked === 'wink' || asked === 'wave' ? asked : this.greetIndex++ % 2 ? 'wink' : 'wave';
    const view: View = { el, bot, scene, camera, rim, clip: el.closest<HTMLElement>('[data-clip]'), greeting, lastGreet: -10 };
    this.views.set(el, view);
    this.seen.observe(el);
    return bot;
  }

  remove(el: HTMLElement) {
    const v = this.views.get(el);
    if (!v) return;
    this.seen.unobserve(el);
    this.views.delete(el);
  }

  bot(el: HTMLElement): Bot | undefined {
    return this.views.get(el)?.bot;
  }

  setLook(el: HTMLElement, look: Look) {
    const v = this.views.get(el);
    if (!v) return;
    v.bot.setLook(look);
    v.rim.color.set(look.eyes);
  }

  private greet(v: View, kind: Greeting) {
    const now = performance.now() / 1000;
    if (now - v.lastGreet < 3) return;
    v.lastGreet = now;
    v.bot.greet(kind);
  }

  /** Say hello on demand (hover, click). */
  hello(el: HTMLElement, kind: Greeting) {
    const v = this.views.get(el);
    if (v && !this.reduced) this.greet(v, kind);
  }

  render(dt: number, t: number) {
    if (this.paused) return;
    const r = this.renderer;
    const vw = innerWidth;
    const vh = innerHeight;
    r.setScissorTest(false);
    r.clear();
    r.setScissorTest(true);
    for (const v of this.views.values()) {
      const rect = v.el.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2 || rect.bottom < 0 || rect.top > vh || rect.right < 0 || rect.left > vw) continue;
      let { left, top, right, bottom } = rect;
      if (v.clip) {
        const c = v.clip.getBoundingClientRect();
        left = Math.max(left, c.left);
        top = Math.max(top, c.top);
        right = Math.min(right, c.right);
        bottom = Math.min(bottom, c.bottom);
        if (right - left < 1 || bottom - top < 1) continue;
      }
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      if (this.pointer.active) v.bot.lookAt(((this.pointer.x - cx) / (vw / 2)) * 1.6, ((this.pointer.y - cy) / (vh / 2)) * 1.6);
      else v.bot.lookAt(Math.sin(t * 0.4 + cx) * 0.35, Math.sin(t * 0.3) * 0.1);
      v.bot.update(dt, t, this.reduced);
      v.camera.aspect = rect.width / rect.height;
      v.camera.updateProjectionMatrix();
      r.setViewport(rect.left, vh - rect.bottom, rect.width, rect.height);
      r.setScissor(left, vh - bottom, right - left, bottom - top);
      r.render(v.scene, v.camera);
    }
  }
}
