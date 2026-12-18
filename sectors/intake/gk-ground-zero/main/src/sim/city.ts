// City loading: decode per-city Natural Earth extracts, rasterise land/water/urban/roads,
// and procedurally generate buildings, trees and a population-density grid.
import { mulberry32, hashStr, valueNoise, clamp, gauss } from '../core/util';

export interface CityDef {
  id: string; name: string; country: string; cc: string; region: string;
  lat: number; lon: number; pop: number; style: string; biome: string;
  grid: number; layout: 'grid' | 'mixed' | 'organic'; maxH: number;
  hot: [number, number, number, number, number][];
  lm: [string, number, number, number, number, number][];
  parks?: [number, number][][];
  rivers?: [number, [number, number][]][];
  note?: string;
}

type Rings = number[][];          // delta-encoded rings
type Poly = Rings[];
interface GeoJSONCity {
  id: string;
  inner: { unit: number; land: Poly[]; lakes: Poly[]; rivers: [[number, string], number[]][]; xrivers: [[number, string], number[]][]; urban: Poly[]; roads: [[number], number[]][]; parks: Poly[] };
  outer: { unit: number; land: Poly[]; lakes: Poly[]; urban: Poly[] };
  places: [string, number, number, number][];
}

export const INNER = 60000;
export const OUTER = 400000;

export interface Raster { half: number; res: number; data: Uint8ClampedArray; canvas: HTMLCanvasElement }

export interface Buildings {
  n: number;
  x: Float32Array; z: Float32Array; w: Float32Array; d: Float32Array; h: Float32Array; rot: Float32Array;
  col: Uint8Array; type: Uint8Array; taper: Float32Array; lm: Int16Array;
}
export interface Trees { n: number; x: Float32Array; z: Float32Array; h: Float32Array; r: Float32Array; kind: Uint8Array; seed: Float32Array }
export interface Landmark { name: string; x: number; z: number; h: number; w: number; idx: number }

export interface City {
  def: CityDef;
  inner: Raster;      // GPU-detail raster (R water, G urban, B roads)
  innerCPU: Raster;   // lower-res copy for lookups
  outer: Raster;
  parks: Raster;
  places: { name: string; x: number; z: number; pop: number }[];
  buildings: Buildings;
  trees: Trees;
  landmarks: Landmark[];
  pop: { res: number; half: number; day: Float32Array; night: Float32Array; totalDay: number; totalNight: number };
  ruralDensity: number;
  buildRadius: number;
}

export const STYLE: Record<string, { res: [number, number]; house: number; wood: number; block: [number, number]; rural: number; informal: number; pal: string[]; roofPal?: string[] }> = {
  us: { res: [1, 2], house: 0.85, wood: 0.9, block: [110, 170], rural: 15, informal: 0, pal: ['#d9d2c3', '#c9b8a0', '#a8543a', '#e8e4da', '#9aa3a8', '#b7a58a', '#8c6b52'] },
  eu: { res: [4, 7], house: 0.25, wood: 0.1, block: [90, 140], rural: 90, informal: 0, pal: ['#e3d6bd', '#d8c39a', '#f0e9dc', '#c9a27a', '#bfb7ab', '#e0cfb0', '#a98a6b'] },
  ru: { res: [5, 16], house: 0.15, wood: 0.15, block: [130, 220], rural: 15, informal: 0, pal: ['#e6e1d5', '#cfd3d4', '#d9c9a8', '#b9b3a8', '#e9dcc6', '#c4b8a6'] },
  jp: { res: [2, 4], house: 0.7, wood: 0.75, block: [60, 100], rural: 150, informal: 0, pal: ['#d8d6d0', '#bfbcb5', '#e8e6e0', '#a9a49b', '#c9c1b2', '#8f8a82'] },
  kr: { res: [12, 25], house: 0.25, wood: 0.1, block: [110, 180], rural: 150, informal: 0, pal: ['#ece8df', '#dcd6ca', '#f2efe8', '#c8c2b6', '#d9cdb7'] },
  cn: { res: [14, 30], house: 0.15, wood: 0.05, block: [150, 250], rural: 220, informal: 0, pal: ['#e3ddd0', '#d1cbc0', '#c8b9a1', '#ece6db', '#b5ada1', '#d9c6a8'] },
  hk: { res: [25, 50], house: 0.05, wood: 0, block: [80, 120], rural: 300, informal: 0, pal: ['#e5e0d8', '#cfc8bd', '#d8d2c8', '#bdb4a8'] },
  latam: { res: [1, 3], house: 0.7, wood: 0.05, block: [80, 120], rural: 45, informal: 0.25, pal: ['#e0cfb3', '#d4a982', '#f0e6d2', '#c7835e', '#b9b09f', '#e5c9a0', '#9fb3a8'] },
  latam_hi: { res: [8, 20], house: 0.4, wood: 0.05, block: [90, 130], rural: 45, informal: 0.15, pal: ['#e0d8c8', '#c9c0ae', '#f0eadc', '#b5ab98', '#d9c7a6'] },
  mideast: { res: [2, 5], house: 0.5, wood: 0, block: [90, 160], rural: 20, informal: 0.05, pal: ['#e3d3b0', '#d8c294', '#efe4cc', '#c9b48a', '#f2ece0', '#bca57c'] },
  sasia: { res: [2, 6], house: 0.55, wood: 0, block: [60, 100], rural: 400, informal: 0.3, pal: ['#e0d6c2', '#d2b48c', '#e8c9a0', '#c7c0b0', '#d9a77c', '#b8c4b8', '#e4d0b8'] },
  seasia: { res: [3, 6], house: 0.5, wood: 0.1, block: [70, 120], rural: 220, informal: 0.15, pal: ['#e6e0d4', '#d6c8ae', '#efe8da', '#c2b8a8', '#d7b98f'] },
  africa: { res: [1, 2], house: 0.85, wood: 0.05, block: [70, 120], rural: 90, informal: 0.5, pal: ['#c9a27a', '#b89270', '#d8c4a6', '#a7856a', '#cbbfa8', '#8f7a66'] },
  oceania: { res: [1, 2], house: 0.85, wood: 0.7, block: [110, 160], rural: 8, informal: 0, pal: ['#e3dccf', '#c8b49a', '#b0603f', '#efeae0', '#9faab0', '#c9a57e'] },
  kp: { res: [6, 15], house: 0.2, wood: 0.05, block: [150, 230], rural: 120, informal: 0, pal: ['#e8e2d2', '#d6dcd8', '#f0d9c0', '#d5e0e6', '#e9d5d0'] },
};

// building type ids
export const BT = { WOOD: 0, MASONRY: 1, RC_MID: 2, RC_HIGH: 3, STEEL: 4, INDUSTRIAL: 5, INFORMAL: 6, MONUMENT: 7, MAST: 8 } as const;
export const COLLAPSE_P50 = [4.5, 6, 10, 13, 12, 5, 2.6, 400, 9];

function decodeRing(enc: number[], unit: number): Float64Array {
  const n = enc.length / 2; const out = new Float64Array(n * 2);
  let x = 0, y = 0;
  for (let i = 0; i < n; i++) { x += enc[2 * i]; y += enc[2 * i + 1]; out[2 * i] = x * unit; out[2 * i + 1] = y * unit; }
  return out;
}

function makeCanvas(res: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas'); c.width = c.height = res;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  return [c, ctx];
}

function drawPolys(ctx: CanvasRenderingContext2D, polys: Poly[], unit: number, half: number, res: number) {
  const s = res / (2 * half);
  for (const poly of polys) {
    ctx.beginPath();
    for (const ring of poly) {
      const r = decodeRing(ring as unknown as number[], unit);
      for (let i = 0; i < r.length; i += 2) {
        const px = (r[i] + half) * s, py = (half - r[i + 1]) * s;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath();
    }
    ctx.fill('evenodd');
  }
}
function drawLines(ctx: CanvasRenderingContext2D, lines: [any, number[]][], unit: number, half: number, res: number, width: (a: any) => number) {
  const s = res / (2 * half);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const [attr, enc] of lines) {
    const r = decodeRing(enc, unit);
    ctx.lineWidth = Math.max(1, width(attr) * s);
    ctx.beginPath();
    for (let i = 0; i < r.length; i += 2) {
      const px = (r[i] + half) * s, py = (half - r[i + 1]) * s;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }
}

function rasterize(g: GeoJSONCity, which: 'inner' | 'outer', res: number, half: number): HTMLCanvasElement {
  const L: any = (g as any)[which];
  const [c, ctx] = makeCanvas(res);
  ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, res, res);
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = '#00ffff';
  drawPolys(ctx, L.land, L.unit, half, res);
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = '#ff0000';
  drawPolys(ctx, L.lakes, L.unit, half, res);
  if (which === 'inner') {
    ctx.strokeStyle = '#ff0000';
    drawLines(ctx, [...L.rivers, ...(L.xrivers || [])], L.unit, half, res, (a) => a[0]);
  }
  // urban: blurred green
  const [uc, uctx] = makeCanvas(res);
  uctx.fillStyle = '#00ff00';
  drawPolys(uctx, L.urban, L.unit, half, res);
  ctx.filter = `blur(${Math.max(1, Math.round(res / 1024))}px)`;
  ctx.drawImage(uc, 0, 0);
  ctx.filter = 'none';
  if (which === 'inner') {
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = '#ff00ff';
    drawPolys(ctx, L.parks, L.unit, half, res);
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = '#0000ff';
    drawLines(ctx, L.roads, L.unit, half, res, (a) => (a[0] === 2 ? 60 : a[0] === 1 ? 42 : 26));
  }
  ctx.globalCompositeOperation = 'source-over';
  return c;
}

export function sampleRaster(r: Raster, x: number, north: number, ch: number): number {
  const px = Math.floor(((x + r.half) / (2 * r.half)) * r.res);
  const py = Math.floor(((r.half - north) / (2 * r.half)) * r.res);
  if (px < 0 || py < 0 || px >= r.res || py >= r.res) return ch === 0 ? 0 : 0;
  return r.data[(py * r.res + px) * 4 + ch] / 255;
}

export async function loadCity(def: CityDef, quality: { buildings: number; trees: number }, onProgress?: (s: string) => void): Promise<City> {
  onProgress?.('Downloading geography…');
  const res = await fetch(`./geo/${def.id}.json`);
  const g: GeoJSONCity = await res.json();
  onProgress?.('Rasterising coastlines, rivers & urban areas…');
  await new Promise((r) => setTimeout(r, 0));
  const innerCanvas = rasterize(g, 'inner', 4096, INNER);
  const [cpuC, cpuCtx] = makeCanvas(2048);
  cpuCtx.drawImage(innerCanvas, 0, 0, 2048, 2048);
  const innerCPU: Raster = { half: INNER, res: 2048, data: cpuCtx.getImageData(0, 0, 2048, 2048).data, canvas: cpuC };
  const inner: Raster = { half: INNER, res: 4096, data: innerCPU.data, canvas: innerCanvas };
  const outerCanvas = rasterize(g, 'outer', 2048, OUTER);
  const outer: Raster = { half: OUTER, res: 2048, data: outerCanvas.getContext('2d')!.getImageData(0, 0, 2048, 2048).data, canvas: outerCanvas };
  const [pc, pctx] = makeCanvas(1024);
  pctx.fillStyle = '#fff';
  drawPolys(pctx, g.inner.parks, g.inner.unit, INNER, 1024);
  const parks: Raster = { half: INNER, res: 1024, data: pctx.getImageData(0, 0, 1024, 1024).data, canvas: pc };

  onProgress?.('Generating buildings…');
  await new Promise((r) => setTimeout(r, 0));
  const kx = Math.cos((def.lat * Math.PI) / 180) * 111320, ky = 110574;
  const toLocal = (lat: number, lon: number) => ({ x: (lon - def.lon) * kx, north: (lat - def.lat) * ky });

  const st = STYLE[def.style] || STYLE.us;
  const rng = mulberry32(hashStr(def.id));
  const hots = def.hot.map(([la, lo, r, w, h]) => ({ ...toLocal(la, lo), r: r * 1000, w, h }));
  const lms = def.lm.map(([name, la, lo, h, w, taper]) => ({ name, ...toLocal(la, lo), h, w, taper }));
  const buildR = clamp(9000 + 8000 * Math.sqrt(def.pop), 12000, 42000);

  const hotAt = (x: number, n: number) => {
    let best = 0, bh = 0;
    for (const hs of hots) {
      const d2 = ((x - hs.x) ** 2 + (n - hs.north) ** 2) / (hs.r * hs.r);
      const v = hs.w * Math.exp(-d2);
      if (v > best) { best = v; bh = hs.h; }
    }
    return [best, bh];
  };

  // ---- pass 1: estimate weights for budget normalisation
  const TILE = 500;
  const nT = Math.ceil((2 * buildR) / TILE);
  const tileU = new Float32Array(nT * nT);
  let wsum = 0;
  const r0 = 2600 + 900 * Math.sqrt(def.pop);
  for (let j = 0; j < nT; j++) for (let i = 0; i < nT; i++) {
    const x = -buildR + (i + 0.5) * TILE, n = -buildR + (j + 0.5) * TILE;
    const r = Math.hypot(x, n);
    if (r > buildR) continue;
    let u = 0, cnt = 0;
    for (let sy = 0; sy < 3; sy++) for (let sx = 0; sx < 3; sx++) {
      const px = x + (sx - 1) * 160, pn = n + (sy - 1) * 160;
      const wv = sampleRaster(innerCPU, px, pn, 0), uv = sampleRaster(innerCPU, px, pn, 1);
      u += wv > 0.5 ? 0 : Math.max(uv, hotAt(px, pn)[0] * 0.9); cnt++;
    }
    u /= cnt;
    tileU[j * nT + i] = u;
    wsum += u / (1 + (r / r0) ** 2);
  }
  const budget = quality.buildings;
  // average lots per (tile·weight) to hit the budget
  const n0 = budget / Math.max(1, wsum);

  const B = { x: [] as number[], z: [] as number[], w: [] as number[], d: [] as number[], h: [] as number[], rot: [] as number[], col: [] as number[], type: [] as number[], taper: [] as number[], lm: [] as number[] };
  const pal = st.pal.map((h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]);
  const blockedByLandmark = (x: number, n: number) => lms.some((l) => Math.abs(x - l.x) < l.w * 0.8 + 25 && Math.abs(n - l.north) < l.w * 0.8 + 25);

  const push = (x: number, n: number, w: number, d: number, h: number, rot: number, type: number, col: number[], taper = 0, lm = -1) => {
    B.x.push(x); B.z.push(-n); B.w.push(w); B.d.push(d); B.h.push(h); B.rot.push(rot);
    B.col.push(col[0], col[1], col[2]); B.type.push(type); B.taper.push(taper); B.lm.push(lm);
  };

  // landmarks first
  const landmarks: Landmark[] = [];
  lms.forEach((l, i) => {
    const nm = l.name.toLowerCase();
    let type: number = BT.STEEL, col = [168, 182, 196];
    const MASTS = ['fernsehturm', 'ostankino', 'milad', 'canton tower', 'cn tower', 'kl tower', 'sky tower', 'space needle', 'strat', 'oriental pearl', 'n seoul', 'eiffel', 'reunion', 'sydney tower', 'hillbrow', 'baghdad tower', 'juche', 'washington monument', 'tokyo tower', 'skytree', 'radio & tv', 'kyiv tv', 'olympiaturm', 'cairo tower', 'motherland', 'qutub', 'minar', 'galata', 'monas', 'national monument'];
    const MONUMENTS = ['pyramid', 'castle', 'cathedral', 'basilica', 'mosque', 'sophia', 'colosseum', 'capitol', 'gate', 'kremlin', 'reichstag', 'parthenon', 'opera', 'dome', 'tiananmen', 'rashtrapati', 'stadium', 'pentagon', 'white house', 'altare', 'notre', 'frauenkirche', 'stephen', 'sagrada', 'azadi', 'arc de', 'elizabeth', 'university', 'senate', 'kicc', 'india gate', 'gateway'];
    if (MASTS.some((m) => nm.includes(m))) { type = BT.MAST; col = [205, 205, 210]; }
    else if (MONUMENTS.some((m) => nm.includes(m))) { type = BT.MONUMENT; col = [206, 196, 176]; }
    if (nm.includes('pyramid')) col = [214, 186, 136];
    if (nm.includes('eiffel') || nm.includes('tokyo tower')) col = nm.includes('eiffel') ? [120, 95, 70] : [220, 90, 50];
    if (/burj khalifa|shanghai tower|lotte world|merdeka|taipei 101|one world/.test(nm)) col = [170, 190, 205];
    const idx = B.x.length;
    push(l.x, l.north, l.w, l.w, l.h, (def.grid * Math.PI) / 180, type, col, l.taper, i);
    landmarks.push({ name: l.name, x: l.x, z: -l.north, h: l.h, w: l.w, idx });
  });

  const orgAngle = (x: number, n: number) => {
    if (def.layout === 'grid') return (def.grid * Math.PI) / 180 + (valueNoise(x / 9000, n / 9000, 7) > 0.82 ? 0.4 : 0);
    const r = Math.hypot(x, n);
    if (def.layout === 'mixed' && r < 4500) return (def.grid * Math.PI) / 180;
    return valueNoise(x / 2600, n / 2600, 3) * Math.PI;
  };

  for (let j = 0; j < nT; j++) for (let i = 0; i < nT; i++) {
    const u = tileU[j * nT + i];
    if (u < 0.04) continue;
    const tx = -buildR + i * TILE, tn = -buildR + j * TILE;
    const cx = tx + TILE / 2, cn = tn + TILE / 2;
    const r = Math.hypot(cx, cn);
    const k = (n0 * u) / (1 + (r / r0) ** 2);        // target lots in this tile
    const [hInf] = hotAt(cx, cn);
    const blockSize = clamp(st.block[0] + (st.block[1] - st.block[0]) * (1 - hInf) * rng(), 55, 260) * (hInf > 0.5 ? 0.85 : 1);
    const street = hInf > 0.4 ? 18 : 14;
    const blocksPerTile = (TILE / blockSize) ** 2;
    let lotsPerBlock = Math.round(Math.sqrt(Math.max(1, k / blocksPerTile)));
    lotsPerBlock = clamp(lotsPerBlock, 1, 7);
    const pKeepBlock = Math.min(1, k / blocksPerTile);
    const ang = orgAngle(cx, cn);
    const ca = Math.cos(ang), sa = Math.sin(ang);
    // iterate blocks in rotated frame covering this tile
    const span = TILE * 0.75;
    const nb = Math.ceil(span / blockSize) + 1;
    // anchor grid to global origin so streets line up between tiles (grid cities)
    const ou = cx * ca + cn * sa, ov = -cx * sa + cn * ca;
    const bu0 = Math.floor((ou - span) / blockSize), bv0 = Math.floor((ov - span) / blockSize);
    for (let bv = bv0; bv < bv0 + 2 * nb; bv++) for (let bu = bu0; bu < bu0 + 2 * nb; bu++) {
      const bcu = (bu + 0.5) * blockSize, bcv = (bv + 0.5) * blockSize;
      const bx = bcu * ca - bcv * sa, bn = bcu * sa + bcv * ca;
      if (bx < tx || bx >= tx + TILE || bn < tn || bn >= tn + TILE) continue;
      if (rng() > pKeepBlock) continue;
      const inner = blockSize - street;
      const lot = inner / lotsPerBlock;
      for (let lv = 0; lv < lotsPerBlock; lv++) for (let lu = 0; lu < lotsPerBlock; lu++) {
        const lcu = bcu - inner / 2 + (lu + 0.5) * lot, lcv = bcv - inner / 2 + (lv + 0.5) * lot;
        const x = lcu * ca - lcv * sa, n = lcu * sa + lcv * ca;
        const water = sampleRaster(innerCPU, x, n, 0), urb = sampleRaster(innerCPU, x, n, 1), road = sampleRaster(innerCPU, x, n, 2);
        if (water > 0.35 || road > 0.3) continue;
        if (sampleRaster(parks, x, n, 0) > 0.3) continue;
        const [hi, hh] = hotAt(x, n);
        if (urb < 0.15 && hi < 0.15 && rng() > 0.15) continue;
        if (blockedByLandmark(x, n)) continue;
        const rr = Math.hypot(x, n);
        const tower = rng() < Math.pow(hi, 1.6) * 0.9;
        let h: number, w: number, d: number, type: number;
        const col = pal[Math.floor(rng() * pal.length)].slice();
        if (tower) {
          const maxH = Math.min(hh, def.maxH);
          h = Math.max(30, maxH * (0.18 + 0.82 * Math.pow(rng(), 1.6)) * (0.45 + 0.55 * hi));
          w = Math.min(lot * 0.9, 22 + rng() * 38 + h * 0.06);
          d = Math.min(lot * 0.9, w * (0.7 + rng() * 0.6));
          type = h > 70 && rng() < 0.6 ? BT.STEEL : BT.RC_HIGH;
          if (type === BT.STEEL) { const g = 120 + rng() * 70; col[0] = g * 0.92; col[1] = g; col[2] = g * 1.08 + 10; }
        } else {
          const isHouse = rng() < st.house * (1 - Math.min(1, hi * 1.5)) * (rr > 2500 ? 1 : 0.4);
          const lotScale = lot / 40;
          if (isHouse) {
            const floors = 1 + Math.floor(rng() * 2.2);
            h = floors * 3.1 + 1.5;
            w = clamp(lot * (0.45 + rng() * 0.35), 8, 40 * Math.max(1, lotScale * 0.6));
            d = clamp(lot * (0.45 + rng() * 0.35), 8, 40 * Math.max(1, lotScale * 0.6));
            type = rng() < st.wood ? BT.WOOD : rng() < st.informal * 1.5 ? BT.INFORMAL : BT.MASONRY;
          } else {
            const [f0, f1] = st.res;
            let floors = f0 + Math.floor(rng() * (f1 - f0 + 1));
            floors = Math.max(1, Math.round(floors * (0.7 + 0.6 * urb) * (1 + hi)));
            h = floors * 3.2;
            const cover = 0.55 + rng() * 0.35;
            w = lot * cover; d = lot * (0.5 + rng() * 0.4);
            if (floors > 9 && (def.style === 'cn' || def.style === 'kr' || def.style === 'hk' || def.style === 'ru' || def.style === 'kp' || def.style === 'latam_hi' || def.style === 'seasia')) {
              // slab/point residential towers
              if (rng() < 0.55) { w = Math.min(lot * 0.85, 18 + rng() * 14); d = Math.min(lot * 0.85, 14 + rng() * 10); }
              else { w = Math.min(lot * 0.95, 50 + rng() * 40); d = 13 + rng() * 6; }
              type = BT.RC_HIGH;
            } else type = floors >= 4 ? BT.RC_MID : rng() < st.informal ? BT.INFORMAL : BT.MASONRY;
            if (rr > 6000 && rng() < 0.06 && urb > 0.3) { // industrial / warehouses
              h = 8 + rng() * 10; w = lot * 0.95; d = lot * 0.9; type = BT.INDUSTRIAL;
              const g = 150 + rng() * 50; col[0] = g; col[1] = g; col[2] = g * 0.98;
            }
            if (type === BT.INFORMAL) { h = 3 + rng() * 3; }
          }
        }
        const jitter = (rng() - 0.5) * 0.08;
        push(x, n, w, d, h, ang + jitter, type, col.map((c) => clamp(c * (0.9 + rng() * 0.2), 0, 255)));
      }
    }
  }

  const N = B.x.length;
  const buildings: Buildings = {
    n: N,
    x: Float32Array.from(B.x), z: Float32Array.from(B.z), w: Float32Array.from(B.w), d: Float32Array.from(B.d),
    h: Float32Array.from(B.h), rot: Float32Array.from(B.rot), col: Uint8Array.from(B.col), type: Uint8Array.from(B.type),
    taper: Float32Array.from(B.taper), lm: Int16Array.from(B.lm),
  };

  onProgress?.('Planting trees…');
  await new Promise((r) => setTimeout(r, 0));
  const trees = genTrees(def, innerCPU, parks, quality.trees, buildR, hotAt);

  onProgress?.('Distributing population…');
  const pop = genPopulation(def, innerCPU, hots, st.rural);

  const places = g.places.map(([name, x, y, p]) => ({ name, x, z: -y, pop: p }));
  return { def, inner, innerCPU, outer, parks, places, buildings, trees, landmarks, pop, ruralDensity: st.rural, buildRadius: buildR };
}

function genTrees(def: CityDef, R: Raster, parks: Raster, budget: number, buildR: number, hotAt: (x: number, n: number) => number[]): Trees {
  const rng = mulberry32(hashStr(def.id + 'trees'));
  const biome = def.biome;
  const forestDensity: Record<string, number> = { temperate_broadleaf: 1, temperate_conifer: 1, boreal: 0.9, mediterranean: 0.45, grassland: 0.2, savanna: 0.3, desert: 0.04, tropical_rainforest: 1, tropical_dry: 0.6, subtropical: 0.85, montane: 0.6 };
  const fd = forestDensity[biome] ?? 0.5;
  const kindFor = () => {
    if (biome === 'boreal' || biome === 'temperate_conifer') return rng() < 0.75 ? 1 : 0;
    if (biome === 'desert') return rng() < 0.5 ? 3 : 2;
    if (biome === 'tropical_rainforest' || biome === 'tropical_dry') return rng() < 0.3 ? 2 : 0;
    if (biome === 'mediterranean') return rng() < 0.4 ? 1 : rng() < 0.3 ? 2 : 0;
    if (biome === 'grassland' || biome === 'savanna') return rng() < 0.5 ? 3 : 0;
    if (biome === 'subtropical') return rng() < 0.15 ? 2 : 0;
    return rng() < 0.2 ? 1 : 0;
  };
  const X: number[] = [], Z: number[] = [], H: number[] = [], Rr: number[] = [], Kd: number[] = [], S: number[] = [];
  const R2 = Math.min(buildR * 1.1, 40000);
  let tries = 0;
  while (X.length < budget && tries < budget * 30) {
    tries++;
    // radial distribution biased toward the centre
    const rr = R2 * Math.pow(rng(), 1.6);
    const a = rng() * Math.PI * 2;
    const x = Math.cos(a) * rr, n = Math.sin(a) * rr;
    const water = sampleRaster(R, x, n, 0);
    if (water > 0.3) continue;
    const urb = sampleRaster(R, x, n, 1), road = sampleRaster(R, x, n, 2);
    if (road > 0.2) continue;
    const park = sampleRaster(parks, x, n, 0);
    const [hi] = hotAt(x, n);
    let p: number;
    if (park > 0.3) p = 0.9;
    else if (urb > 0.3) p = 0.12 * (1 - hi) * (fd * 0.6 + 0.4);
    else p = fd * 0.9;
    if (rng() > p) continue;
    const kind = park > 0.3 && biome !== 'desert' ? (rng() < 0.15 ? 1 : 0) : kindFor();
    const hgt = kind === 3 ? 1.5 + rng() * 2.5 : kind === 2 ? 8 + rng() * 10 : kind === 1 ? 10 + rng() * 16 : 8 + rng() * 14;
    X.push(x); Z.push(-n); H.push(hgt); Rr.push(kind === 1 ? hgt * 0.22 : kind === 3 ? hgt * 0.7 : hgt * 0.38); Kd.push(kind); S.push(rng());
  }
  return { n: X.length, x: Float32Array.from(X), z: Float32Array.from(Z), h: Float32Array.from(H), r: Float32Array.from(Rr), kind: Uint8Array.from(Kd), seed: Float32Array.from(S) };
}

function genPopulation(def: CityDef, R: Raster, hots: { x: number; north: number; r: number; w: number; h: number }[], rural: number) {
  const res = 512, half = INNER, cell = (2 * half) / res, cellKm2 = (cell / 1000) ** 2;
  const day = new Float32Array(res * res), night = new Float32Array(res * res);
  const b = 5000 * Math.sqrt(Math.max(0.3, def.pop) / 8) + 3000;
  // CBD dominance grows with metro size (Manhattan, Marunouchi) and is weaker in smaller cities
  const cw = clamp(Math.sqrt(def.pop / 20), 0.35, 1);
  let sd = 0, sn = 0;
  const ruralArr = new Float32Array(res * res);
  for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) {
    const x = -half + (i + 0.5) * cell, n = half - (j + 0.5) * cell;
    const water = sampleRaster(R, x, n, 0);
    if (water > 0.5) continue;
    const u = sampleRaster(R, x, n, 1);
    const r = Math.hypot(x, n);
    let hw = 0, hb = 0;
    for (const h of hots) {
      const d2 = ((x - h.x) ** 2 + (n - h.north) ** 2);
      hw += h.w * Math.exp(-d2 / (h.r * h.r * 6));
      hb += h.w * (h.h / 200) * Math.exp(-d2 / (h.r * h.r));
    }
    const noise = 0.75 + 0.5 * valueNoise(x / 1500, n / 1500, 11);
    // two-scale monocentric profile: a dense CBD core on top of a broad metropolitan decay;
    // commuters concentrate the daytime population into the core and business hot spots
    const decay = Math.exp(-r / b), core = Math.exp(-r / (b * 0.32));
    const urb = Math.max(u, Math.min(1, hw * 0.8));
    const nv = urb * (0.12 + 0.9 * decay + 0.45 * cw * core) * (1 + 0.6 * hw) * noise;
    const dv = urb * (0.06 + 0.5 * decay + 1.7 * cw * core) * noise + 6.0 * cw * hb;
    night[j * res + i] = nv; day[j * res + i] = dv;
    sn += nv; sd += dv;
    ruralArr[j * res + i] = (1 - Math.min(1, urb * 2)) * rural * cellKm2;
  }
  const target = def.pop * 1e6 * 0.94;
  let rTot = 0; for (let k = 0; k < ruralArr.length; k++) rTot += ruralArr[k];
  const urbanTarget = Math.max(target * 0.5, target - rTot);
  let totalDay = 0, totalNight = 0;
  for (let k = 0; k < res * res; k++) {
    night[k] = (night[k] / sn) * urbanTarget + ruralArr[k];
    day[k] = (day[k] / sd) * urbanTarget + ruralArr[k];
    totalDay += day[k]; totalNight += night[k];
  }
  return { res, half, day, night, totalDay, totalNight };
}

export { gauss };
