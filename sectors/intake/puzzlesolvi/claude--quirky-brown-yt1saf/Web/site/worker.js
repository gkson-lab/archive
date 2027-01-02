// reads frames and finds the move. nothing leaves this worker but text
importScripts('core.js');
let C, mode = 'puzzle', cap = 0, buf = 0;
const call = (f, types = [], args = []) => { const p = C.ccall(f, 'number', types, args); const s = C.UTF8ToString(p); C._ps_free(p); return s ? JSON.parse(s) : {}; };
const uses = m => C.ccall('ps_set_mode', null, ['string', 'number'], ['best', m === 'game' ? 0 : 1]);
const ready = Core().then(c => { C = c; C.ccall('ps_init', null, ['string'], ['']); uses(mode); });
// the floating window. words only, so it can't be taken for a board. drawn here, where a page in the background still can
const card = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(640, 300) : null, k = card && card.getContext('2d');
let pen = null, big = '-', small = 'ready', grade = '', clock = 0;
const tint = { brilliant: '#2fd0b1', great: '#8bb4dc', best: '#96cf5c', excellent: '#96cf5c', good: '#a9c98a', tricky: '#d29bff', inaccuracy: '#f7c631', mistake: '#ffa459', miss: '#ff8d80', blunder: '#ff6b5a' };
function paint() {
  if (!pen || pen.desiredSize <= 0) return;
  k.fillStyle = '#000'; k.fillRect(0, 0, 640, 300); k.textAlign = 'center'; k.fillStyle = '#fff'; k.font = '700 130px sans-serif'; k.fillText(big, 320, 130, 600);
  if (grade) { k.font = '700 56px sans-serif'; k.fillStyle = tint[grade] || '#fff'; k.fillText(grade, 320, 200, 600); }
  k.font = '44px sans-serif'; k.fillStyle = '#bbb'; k.fillText(small, 320, 265, 600);
  if (eye && (beats & 1)) { k.fillStyle = '#96cf5c'; k.beginPath(); k.arc(606, 34, 12, 0, 7); k.fill(); }     // blinks while it's awake. a dot that stands still means the phone froze the page
  const f = new VideoFrame(card, { timestamp: Math.round(performance.now() * 1000) }); pen.write(f).catch(() => { f.close(); pen = null; });
}
const tell = (a, b, c = '') => { if (a !== null) { big = a; grade = c; } if (b !== null) small = b; paint(); postMessage({ show: [big, small, grade] }); };
// what happened, for a bug report. numbers only
let beats = 0, left = 0, woke = 0, hidden = false, log = { looks: 0, away: 0, gap: 0, size: '', seen: {}, seenAway: {} }, last = 0, stuck = 0, keep = null;
const note = st => {
  const t = Date.now(); if (last) log.gap = Math.max(log.gap, t - last); last = t; log.looks++; if (hidden) log.away++;
  const c = hidden ? log.seenAway : log.seen; c[st] = (c[st] || 0) + 1; postMessage({ log });
};
// this page has no board on it, so there's nothing to find until another tab or app is in front
const words = st => st.covered ? 'move this window off the board' : st.status === 'moving' ? 'reading' : st.status === 'unknown' ? "can't read the pieces" : hidden || st.still ? "can't see a board" : 'no board yet. open your puzzle';
const nice = m => `${m.uci.slice(0, 2)} to ${m.uci.slice(2, 4)}${m.uci[4] ? ' = ' + m.uci[4].toUpperCase() : ''}${m.mate > 0 ? ', mate in ' + m.mate : ''}`;
function solve(st) {
  // a quick answer first, then a harder look. shorter in a rush
  for (const ms of mode === 'rush' ? [120, 400] : mode === 'game' ? [300] : [150, 900]) {
    const a = call('ps_analyze', ['number'], [ms]), m = a.lines && a.lines[a.pick];
    postMessage({ last: a.played && a.playedGrade ? `they played ${a.played}: ${a.playedGrade}` : '' });
    if (!m) { tell('-', a.over || 'no move'); break; }
    tell(m.san, nice(m) + (ms >= 300 ? '' : ' ...'), m.grade); postMessage({ move: { uci: m.uci, san: m.san, grade: m.grade } });
    if (m.mate > 0 && m.mate < 4) break;
  }
}
// what you just played, graded while the other side thinks. a rush has no time for it
function theirs() {
  const a = mode === 'rush' ? {} : call('ps_analyze', ['number'], [100]);
  if (a.over) return tell(a.played || '-', a.over, a.playedGrade);
  if (a.played && a.playedGrade) { tell(a.played, 'you played. their turn', a.playedGrade); postMessage({ last: `you played ${a.played}: ${a.playedGrade}` }); } else tell('-', 'their turn');
}
function look(st) {
  const w = st.status; stuck = w === 'moving' ? stuck + 1 : 0;
  if (w === 'new' && st.fen) { if (st.mine) { tell('...', 'thinking'); solve(st); } else theirs(); }
  else if (w === 'noboard' || w === 'unknown') tell('-', words(st));
  else if (w === 'moving' && st.covered && stuck === 4) tell('-', words(st));
  else if (stuck === 12) tell('-', 'is something over the board?');
  else if (w === 'moving' && big === '-' && stuck < 12) tell(null, words(st));
}
function see(data, w, h, tries) {
  if (data.length > cap) { if (buf) C._free(buf); buf = C._malloc(cap = data.length); }
  C.HEAPU8.set(data, buf); C._ps_set_desktop(w > h ? 1 : 0); log.size = w + 'x' + h; let st;
  for (let i = 0; i < tries; i++) { st = call('ps_frame', ['number', 'number', 'number', 'number'], [buf, w, h, w * 4]); if (st.status === 'new') break; }
  st.still = tries > 1; note(st.status); look(st);
}
// watches a screen from in here, so it doesn't need the page to be awake
let eye = null, run = 0;
async function watch(track) {
  const me = ++run, rd = new MediaStreamTrackProcessor({ track, maxBufferSize: 1 }).readable.getReader(); eye = track; let cv = null, g, soon = 0;
  for (;;) {
    const { value: f, done } = await rd.read(); if (done || me !== run) { if (f) f.close(); break; }
    if (performance.now() < soon) { f.close(); continue; }
    const w0 = f.displayWidth, h0 = f.displayHeight, z = Math.min(1, 1300 / Math.min(w0, h0)), w = Math.round(w0 * z), h = Math.round(h0 * z);
    if (!cv || cv.width !== w || cv.height !== h) { cv = new OffscreenCanvas(w, h); g = cv.getContext('2d', { willReadFrequently: true }); }
    g.drawImage(f, 0, 0, w, h); f.close(); keep = hidden || !log.away ? cv : keep;
    see(new Uint8Array(g.getImageData(0, 0, w, h).data.buffer), w, h, 1); soon = performance.now() + (mode === 'rush' ? 20 : 80);
  }
}
onmessage = async ({ data: d }) => {
  await ready;
  if (d.mode) { mode = d.mode; uses(mode); C._ps_lost(); }
  if ('elo' in d) C.ccall('ps_set_elo', null, ['number'], [d.elo]);
  if (d.flip) { C._ps_flip(); look({ ...call('ps_state'), status: 'new' }); }
  if (d.turn) { C._ps_swap_turn(); look({ ...call('ps_state'), status: 'new' }); }
  if (d.lost) { C._ps_lost(); log = { looks: 0, away: 0, gap: 0, size: '', seen: {}, seenAway: {}, how: d.lost }; last = stuck = 0; tell('-', 'reading'); }
  if ('hidden' in d) {
    // a phone that freezes the page stops this clock too, so few beats for the time away means it was asleep. quiet looks alone don't: a still screen sends no frames
    if (d.hidden) { left = d.at; woke = beats; }
    else if (hidden && left) { const away = (d.at - left) / 1000, awake = beats - woke; log.asleep = away > 4 && awake < away / 3; log.spell = Math.round(away); postMessage({ log, asleep: log.asleep }); left = 0; }
    hidden = d.hidden; if (!hidden && keep && keep.width) { const s = 160 / keep.width, o = new OffscreenCanvas(160, Math.round(keep.height * s)); o.getContext('2d').drawImage(keep, 0, 0, o.width, o.height); const b = o.transferToImageBitmap(); postMessage({ saw: b }, [b]); } }
  if (d.pen) try { const v = new VideoTrackGenerator(); pen = v.writable.getWriter(); clearInterval(clock); clock = setInterval(paint, 500); postMessage({ window: v.track }, [v.track]); paint(); } catch (e) { pen = null; postMessage({ window: null }); }
  if (d.track) watch(d.track).catch(e => { log.error = String(e); postMessage({ log, blind: true }); });
  if (d.stop) { run++; if (eye) eye.stop(); eye = keep = null; tell('-', d.stop); }
  if (d.rgba) { see(new Uint8Array(d.rgba), d.w, d.h, d.still ? 3 : 1); postMessage({ next: true }); }
};
setInterval(() => { beats++; postMessage({ beat: true }); }, 500);
ready.then(() => postMessage({ ready: true, eye: typeof MediaStreamTrackProcessor !== 'undefined', pen: typeof VideoTrackGenerator !== 'undefined' }), e => postMessage({ error: String(e) }));
