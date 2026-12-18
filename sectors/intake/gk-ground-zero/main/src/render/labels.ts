// Screen-space labels for landmarks and nearby towns, with overlap culling.
import * as THREE from 'three';
import type { Engine } from './engine';
import type { City } from '../sim/city';

interface L { el: HTMLDivElement; p: THREE.Vector3; kind: 'lm' | 'place'; pri: number; minD: number; maxD: number }

export class Labels {
  private items: L[] = [];
  visible = true;
  private v = new THREE.Vector3();
  constructor(private engine: Engine, private root: HTMLElement) {}

  setCity(city: City) {
    this.root.innerHTML = '';
    this.items = [];
    for (const lm of city.landmarks) {
      const el = document.createElement('div');
      el.className = 'lbl lbl-lm';
      el.textContent = lm.name;
      this.root.appendChild(el);
      this.items.push({ el, p: new THREE.Vector3(lm.x, lm.h + 12, lm.z), kind: 'lm', pri: lm.h, minD: 0, maxD: 26000 + lm.h * 40 });
    }
    const places = [...city.places].sort((a, b) => b.pop - a.pop).slice(0, 80);
    for (const pl of places) {
      if (Math.hypot(pl.x, pl.z) < 3000) continue;
      const el = document.createElement('div');
      el.className = 'lbl lbl-place';
      el.innerHTML = `<b>${pl.name}</b>`;
      this.root.appendChild(el);
      this.items.push({ el, p: new THREE.Vector3(pl.x, 0, pl.z), kind: 'place', pri: pl.pop / 1e4, minD: 12000, maxD: 2.5e6 });
    }
  }

  update() {
    const cam = this.engine.camera;
    const w = this.root.clientWidth, h = this.root.clientHeight;
    if (!this.visible) { for (const it of this.items) it.el.style.display = 'none'; return; }
    const placed: [number, number, number, number][] = [];
    const camD = cam.position.distanceTo(this.engine.controls.target);
    const order = this.items.map((it, i) => i).sort((a, b) => this.items[b].pri - this.items[a].pri);
    for (const i of order) {
      const it = this.items[i];
      const d = cam.position.distanceTo(it.p);
      const show = it.kind === 'lm' ? d < it.maxD && camD < 60000 : camD > it.minD && d < Math.min(it.maxD, camD * 2.6 + 15000);
      if (!show) { it.el.style.display = 'none'; continue; }
      this.v.copy(it.p).project(cam);
      if (this.v.z > 1 || this.v.z < -1 || Math.abs(this.v.x) > 1.05 || Math.abs(this.v.y) > 1.05) { it.el.style.display = 'none'; continue; }
      const x = (this.v.x * 0.5 + 0.5) * w, y = (-this.v.y * 0.5 + 0.5) * h;
      const bw = it.el.textContent!.length * 6.5 + 14, bh = 18;
      let overlap = false;
      for (const [px, py, pw, ph] of placed) if (Math.abs(px - x) < (pw + bw) / 2 && Math.abs(py - y) < (ph + bh) / 2) { overlap = true; break; }
      if (overlap) { it.el.style.display = 'none'; continue; }
      placed.push([x, y, bw, bh]);
      it.el.style.display = 'block';
      it.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
    }
  }
}
