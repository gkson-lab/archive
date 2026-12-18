// GK Labs GROUND ZERO — geographic preprocessing.
// Clips Natural Earth 1:10m vectors (public domain, naturalearthdata.com) around every city
// in src/data/cities.json and writes compact per-city JSON files to public/geo/.
// Usage: NE_DIR=/path/to/natural-earth-geojson node scripts/build-geo.mjs
import fs from 'node:fs';
import path from 'node:path';

const NE = process.env.NE_DIR;
if (!NE) { console.error('Set NE_DIR to a folder with Natural Earth 10m GeoJSON files'); process.exit(1); }
const OUT = 'public/geo';
fs.mkdirSync(OUT, { recursive: true });
const cities = JSON.parse(fs.readFileSync('src/data/cities.json', 'utf8'));

const INNER = 60000;   // half-size of the detailed city domain (m)
const OUTER = 400000;  // half-size of the regional domain (m)

const load = (n) => {
  const p = path.join(NE, n + '.geojson');
  if (!fs.existsSync(p)) { console.warn('missing', n); return []; }
  console.log('loading', n);
  return JSON.parse(fs.readFileSync(p, 'utf8')).features;
};

function bboxOf(coords, bb = [Infinity, Infinity, -Infinity, -Infinity]) {
  if (typeof coords[0] === 'number') {
    if (coords[0] < bb[0]) bb[0] = coords[0];
    if (coords[1] < bb[1]) bb[1] = coords[1];
    if (coords[0] > bb[2]) bb[2] = coords[0];
    if (coords[1] > bb[3]) bb[3] = coords[1];
    return bb;
  }
  for (const c of coords) bboxOf(c, bb);
  return bb;
}
function prep(features) {
  return features.filter(f => f.geometry).map(f => ({ f, bb: f.bbox || bboxOf(f.geometry.coordinates) }));
}
function polysOf(g) { return g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []; }
function linesOf(g) { return g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []; }

function clipRing(pts, H) {
  // Sutherland–Hodgman against the square [-H,H]^2
  const edges = [
    (p) => p[0] >= -H, (p) => p[0] <= H, (p) => p[1] >= -H, (p) => p[1] <= H,
  ];
  const inter = [
    (a, b) => { const t = (-H - a[0]) / (b[0] - a[0]); return [-H, a[1] + t * (b[1] - a[1])]; },
    (a, b) => { const t = (H - a[0]) / (b[0] - a[0]); return [H, a[1] + t * (b[1] - a[1])]; },
    (a, b) => { const t = (-H - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), -H]; },
    (a, b) => { const t = (H - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), H]; },
  ];
  let out = pts;
  for (let e = 0; e < 4; e++) {
    const inp = out; out = [];
    if (!inp.length) break;
    let prev = inp[inp.length - 1];
    for (const cur of inp) {
      const ci = edges[e](cur), pi = edges[e](prev);
      if (ci) { if (!pi) out.push(inter[e](prev, cur)); out.push(cur); }
      else if (pi) out.push(inter[e](prev, cur));
      prev = cur;
    }
  }
  return out;
}

function clipLine(pts, H) {
  // Liang–Barsky per segment, returns array of polylines
  const res = []; let cur = null;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    let t0 = 0, t1 = 1; const dx = b[0] - a[0], dy = b[1] - a[1];
    const p = [-dx, dx, -dy, dy], q = [a[0] + H, H - a[0], a[1] + H, H - a[1]];
    let ok = true;
    for (let k = 0; k < 4; k++) {
      if (p[k] === 0) { if (q[k] < 0) { ok = false; break; } }
      else { const r = q[k] / p[k]; if (p[k] < 0) { if (r > t1) { ok = false; break; } if (r > t0) t0 = r; } else { if (r < t0) { ok = false; break; } if (r < t1) t1 = r; } }
    }
    if (!ok) { if (cur) { res.push(cur); cur = null; } continue; }
    const A = [a[0] + t0 * dx, a[1] + t0 * dy], B = [a[0] + t1 * dx, a[1] + t1 * dy];
    if (!cur) cur = [A];
    cur.push(B);
    if (t1 < 1) { res.push(cur); cur = null; }
  }
  if (cur) res.push(cur);
  return res.filter(l => l.length >= 2);
}

function simplify(pts, tol, closed) {
  if (pts.length <= 4) return pts;
  const t2 = tol * tol;
  const keep = new Uint8Array(pts.length); keep[0] = 1; keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    const ax = pts[s][0], ay = pts[s][1], bx = pts[e][0], by = pts[e][1];
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
    let md = -1, mi = -1;
    for (let i = s + 1; i < e; i++) {
      let d;
      if (L2 === 0) { const ex = pts[i][0] - ax, ey = pts[i][1] - ay; d = ex * ex + ey * ey; }
      else { const c = ((pts[i][0] - ax) * dx + (pts[i][1] - ay) * dy) / L2; const tc = Math.max(0, Math.min(1, c)); const ex = ax + tc * dx - pts[i][0], ey = ay + tc * dy - pts[i][1]; d = ex * ex + ey * ey; }
      if (d > md) { md = d; mi = i; }
    }
    if (md > t2) { keep[mi] = 1; stack.push([s, mi], [mi, e]); }
  }
  const out = pts.filter((_, i) => keep[i]);
  return closed && out.length < 3 ? [] : out;
}

function ringArea(r) { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]); return a / 2; }

// delta-encode a list of [x,y] (meters) as integers of `unit` meters
function enc(pts, unit) {
  const out = []; let px = 0, py = 0;
  for (const p of pts) { const x = Math.round(p[0] / unit), y = Math.round(p[1] / unit); out.push(x - px, y - py); px = x; py = y; }
  return out;
}

const land = prep(load('ne_10m_land'));
const lakes = prep([...load('ne_10m_lakes'), ...load('ne_10m_lakes_europe'), ...load('ne_10m_lakes_north_america')]);
const rivers = prep([...load('ne_10m_rivers_lake_centerlines'), ...load('ne_10m_rivers_europe'), ...load('ne_10m_rivers_north_america')]);
const urban = prep(load('ne_10m_urban_areas'));
const roads = prep(load('ne_10m_roads'));
const placesAll = load('ne_10m_populated_places_simple');

function riverWidth(props) {
  const sr = props.scalerank ?? 6;
  return sr <= 1 ? 700 : sr <= 3 ? 420 : sr <= 5 ? 250 : sr <= 7 ? 150 : sr <= 9 ? 90 : 60;
}

function processCity(city) {
  const lat0 = city.lat, lon0 = city.lon;
  const kx = Math.cos(lat0 * Math.PI / 180) * 111320, ky = 110574;
  const proj = (c) => [(c[0] - lon0) * kx, (c[1] - lat0) * ky];
  const bbFor = (H) => { const m = 1.05; return [lon0 - H * m / kx, lat0 - H * m / ky, lon0 + H * m / kx, lat0 + H * m / ky]; };
  const hit = (bb, q) => !(bb[2] < q[0] || bb[0] > q[2] || bb[3] < q[1] || bb[1] > q[3]);

  const polys = (set, H, tol, unit, minArea) => {
    const q = bbFor(H); const out = [];
    for (const { f, bb } of set) {
      if (!hit(bb, q)) continue;
      for (const poly of polysOf(f.geometry)) {
        const rings = [];
        for (const ring of poly) {
          const rb = bboxOf(ring); if (!hit(rb, q)) continue;
          let r = clipRing(ring.map(proj), H);
          if (r.length < 3) continue;
          r = simplify(r, tol, true);
          if (r.length < 3 || Math.abs(ringArea(r)) < minArea) continue;
          rings.push(enc(r, unit));
        }
        if (rings.length) out.push(rings);
      }
    }
    return out;
  };
  const lines = (set, H, tol, unit, attr, filter) => {
    const q = bbFor(H); const out = [];
    for (const { f, bb } of set) {
      if (!hit(bb, q)) continue;
      if (filter && !filter(f.properties)) continue;
      for (const ln of linesOf(f.geometry)) {
        for (const piece of clipLine(ln.map(proj), H)) {
          const s = simplify(piece, tol, false);
          if (s.length >= 2) out.push([attr(f.properties), enc(s, unit)]);
        }
      }
    }
    return out;
  };

  const inner = {
    unit: 5,
    land: polys(land, INNER, 15, 5, 2000),
    lakes: polys(lakes, INNER, 15, 5, 2000),
    rivers: lines(rivers, INNER, 15, 5, (p) => [riverWidth(p), p.name || p.name_en || '']),
    urban: polys(urban, INNER, 40, 5, 20000),
    roads: lines(roads, INNER, 25, 5, (p) => [p.expressway ? 2 : /Major/.test(p.type || '') ? 1 : 0], (p) => !/Ferry/i.test(p.type || '')),
    xrivers: (city.rivers || []).map(([w, pts]) => [[w, "manual"], enc(pts.map(([la, lo]) => proj([lo, la])), 5)]),
    parks: (city.parks || []).map((ring) => [enc(ring.map(([la, lo]) => proj([lo, la])), 5)]),
  };
  const outer = {
    unit: 50,
    land: polys(land, OUTER, 250, 50, 1e6),
    lakes: polys(lakes, OUTER, 250, 50, 1e6),
    urban: polys(urban, OUTER, 400, 50, 2e6),
  };
  const places = [];
  for (const f of placesAll) {
    const p = f.properties; const c = f.geometry.coordinates;
    const [x, y] = proj(c);
    if (Math.abs(x) < OUTER && Math.abs(y) < OUTER && (p.pop_max || 0) >= 20000) places.push([p.name, Math.round(x), Math.round(y), p.pop_max]);
  }
  places.sort((a, b) => b[3] - a[3]);
  const data = { id: city.id, inner, outer, places: places.slice(0, 400) };
  const json = JSON.stringify(data);
  fs.writeFileSync(path.join(OUT, city.id + '.json'), json);
  const rn = [...new Set(inner.rivers.map(r => r[0][1]).filter(Boolean))].slice(0, 8).join(', ');
  console.log(city.id.padEnd(14), (json.length / 1024).toFixed(0).padStart(5) + ' KB', 'land', inner.land.length, 'lakes', inner.lakes.length, 'rivers', inner.rivers.length, 'urban', inner.urban.length, 'roads', inner.roads.length, '|', rn);
}

const only = process.argv[2];
for (const c of cities) if (!only || c.id === only) processCity(c);

// Global datasets for the globe / war room
const wa = 'node_modules/world-atlas/countries-50m.json';
if (fs.existsSync(wa)) fs.copyFileSync(wa, path.join(OUT, 'countries-50m.json'));
const gp = placesAll.map(f => f.properties).filter(p => (p.pop_max || 0) >= 150000)
  .map(p => [p.name, p.adm0name, p.adm0_a3, +p.latitude.toFixed(3), +p.longitude.toFixed(3), p.pop_max, p.adm0cap ? 1 : 0])
  .sort((a, b) => b[5] - a[5]);
fs.writeFileSync(path.join(OUT, 'places.json'), JSON.stringify(gp));
console.log('global places', gp.length);
