const $ = id => document.getElementById(id), W = new Worker('worker.js');
const cv = document.createElement('canvas'), g = cv.getContext('2d', { willReadFrequently: true }), k = $('card').getContext('2d');
let stream = null, screen = null, idle = false, can = {}, big = '-', small = 'loading', grade = '', timer = 0, lastSaid = '', hum = null, drawn = false;

function show(a, b, c = '') {
  if (a !== null) grade = c; big = a ?? big; small = b ?? small; $('move').textContent = big; $('sub').textContent = small; $('grade').textContent = grade; $('grade').dataset.g = grade; if (drawn) paint();
  // the same words where the phone shows what's playing
  if (hum && !quiet() && navigator.mediaSession && window.MediaMetadata) navigator.mediaSession.metadata = new MediaMetadata({ title: grade ? `${big}, ${grade}` : big, artist: small });
}
function paint() {        // only where the worker can't draw the floating window itself
  k.fillStyle = '#000'; k.fillRect(0, 0, 640, 300); k.textAlign = 'center'; k.fillStyle = '#fff';
  k.font = '700 130px sans-serif'; k.fillText(big, 320, 130, 600); k.font = '700 56px sans-serif'; k.fillText(grade, 320, 200, 600); k.font = '44px sans-serif'; k.fillStyle = '#bbb'; k.fillText(small, 320, 265, 600);
}
const spoken = m => { const n = { N: 'knight', B: 'bishop', R: 'rook', Q: 'queen', K: 'king', O: 'castle' }[m.san[0]] || 'pawn'; return n === 'castle' ? n : `${n} ${m.uci.slice(0, 2)} to ${m.uci.slice(2, 4)}`; };
// a phone puts a page to sleep once another app is in front, unless it's playing something. this is too quiet to hear
// with music on, stay silent instead, or it would cut the music off. then the phone may freeze the page, so that's only for who asks for it
const quiet = () => $('music').checked;
const keepMusic = v => { try { localStorage.setItem('music', v ? 1 : 0); } catch { } };
try { $('music').checked = localStorage.getItem('music') === '1'; } catch { }
function mix() { try { navigator.audioSession.type = quiet() ? 'ambient' : 'playback'; } catch { } }
function hush() {
  mix(); if (quiet()) return;
  if (hum) return hum.play().catch(() => {});
  const n = 16000, b = new DataView(new ArrayBuffer(44 + n * 2)), w = (o, s) => [...s].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); b.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true); b.setUint32(24, 8000, true); b.setUint32(28, 16000, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); w(36, 'data'); b.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) b.setInt16(44 + i * 2, Math.round(12 * Math.sin(i * Math.PI / 40)), true);
  hum = new Audio(URL.createObjectURL(new Blob([b.buffer], { type: 'audio/wav' }))); hum.loop = true; hum.addEventListener('pause', () => { if (!quiet()) cut(); }); return hum.play().catch(() => {});
}
// another app's sound pauses whatever a page is playing. start it again, and count how often
let cuts = 0, fails = 0;
function wake() {
  if (!stream) return;
  for (const m of [$('pip'), quiet() ? null : hum, screen]) if (m && m.paused) m.play().catch(() => { fails++; });
}
function cut() { if (stream) { cuts++; for (const t of [0, 150, 500, 1500]) setTimeout(wake, t); } }
$('pip').addEventListener('pause', cut);
if (navigator.mediaSession) for (const a of ['play', 'pause', 'stop']) try { navigator.mediaSession.setActionHandler(a, wake); } catch { }
function plug(track) {
  const v = $('pip'); drawn = !track; if (drawn) paint();
  v.srcObject = track ? new MediaStream([track]) : $('card').captureStream(5); v.play().catch(() => {});
}
W.onmessage = ({ data: d }) => {
  if (d.error) show('-', d.error);
  if (d.ready) { idle = true; can = d; show('-', 'ready'); if (d.pen) W.postMessage({ pen: true }); else plug(null); }
  if ('window' in d) try { plug(d.window); } catch { plug(null); }
  if (d.beat) wake();
  if (d.show) show(...d.show);
  if (d.asleep && stream) {
    if (quiet()) { $('music').checked = false; keepMusic(false); hush(); $('note').textContent = 'your phone froze this page while you were away, so "let my music play" is off now. go back to your puzzle.'; }
    else $('note').textContent = 'your phone froze this page while you were away. tap stop, then watch my screen again, and keep the floating window open.';
  }
  if ('last' in d) $('last').textContent = d.last;
  if (d.move && d.move.uci !== lastSaid) { lastSaid = d.move.uci; if ($('say').checked) { speechSynthesis.cancel(); speechSynthesis.speak(new SpeechSynthesisUtterance(`${spoken(d.move)}, ${d.move.grade}`)); } }
  if (d.log) { const l = d.log, c = o => Object.entries(o).map(x => x.join(' ')).join(', ') || 'nothing'; $('log').textContent = `${l.looks} looks, ${l.away} while away, longest gap ${(l.gap / 1000).toFixed(1)} s, ${l.size}, ${l.how}${drawn ? ', drawn here' : ''}, music ${quiet() ? 'on' : 'off'}, paused ${cuts} times, ${fails} failed restarts${l.spell ? `, last away ${l.spell} s ${l.asleep ? 'asleep' : 'awake'}` : ''}. here: ${c(l.seen)}. away: ${c(l.seenAway)}${l.error ? '. ' + l.error : ''}`; }
  if (d.saw) { const s = $('saw'); s.width = d.saw.width; s.height = d.saw.height; s.getContext('2d').drawImage(d.saw, 0, 0); d.saw.close(); }
  if (d.blind && stream) look();
  if (d.next) { idle = true; tick(); }
};
W.onerror = e => show('-', e.message || 'the reader stopped');

function send(src, w, h, still) {
  const s = Math.min(1, 1300 / Math.min(w, h)); cv.width = Math.round(w * s); cv.height = Math.round(h * s);
  g.drawImage(src, 0, 0, cv.width, cv.height); const p = g.getImageData(0, 0, cv.width, cv.height).data.buffer;
  idle = false; W.postMessage({ rgba: p, w: cv.width, h: cv.height, still }, [p]);
}
function tick() {
  clearTimeout(timer); if (!screen) return;
  timer = setTimeout(() => { if (screen && idle && screen.videoWidth) send(screen, screen.videoWidth, screen.videoHeight); else tick(); }, $('mode').value === 'rush' ? 30 : 100);
}
async function look() {   // the page does the watching, where the worker can't
  screen = document.createElement('video'); screen.muted = screen.playsInline = true; screen.srcObject = stream; W.postMessage({ lost: 'page' }); await screen.play(); tick();
}
function stop(why) {
  if (stream) stream.getTracks().forEach(t => t.stop());
  stream = screen = null; clearTimeout(timer); if (hum) hum.pause(); $('go').textContent = 'watch my screen'; W.postMessage({ stop: why });
}
$('go').onclick = async () => {
  if (stream) return stop('stopped');
  if (!navigator.mediaDevices?.getDisplayMedia) return show('-', 'needs safari on ios 27. a screenshot works too');
  hush();
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 15 }, audio: false });
    const t = stream.getVideoTracks()[0]; t.onended = () => stop('sharing ended'); t.onmute = () => show(null, 'paused by the phone'); t.onunmute = () => show(null, 'reading'); hush();
    $('go').textContent = 'stop'; $('note').textContent = ''; lastSaid = ''; cuts = fails = 0;
    if (can.eye) try { const c = t.clone(); W.postMessage({ lost: 'worker' }); W.postMessage({ track: c }, [c]); return; } catch { }
    await look();
  } catch (e) { stop(e.name === 'NotAllowedError' ? 'sharing not allowed' : e.message); }
};
$('float').onclick = async () => {
  const v = $('pip');
  try {
    if (v.paused) await v.play();
    if (v.webkitSetPresentationMode) v.webkitSetPresentationMode('picture-in-picture'); else if (v.requestPictureInPicture) await v.requestPictureInPicture(); else throw new Error('not in this browser');
  } catch (e) { show(null, 'floating: ' + e.message); }
};
$('pic').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try { const b = await createImageBitmap(f); W.postMessage({ lost: 'picture' }); send(b, b.width, b.height, true); b.close(); } catch { show('-', "can't open that picture"); }
};
// how strong to play in a bot game. this engine can hold itself back to anything up to 2850. above that it plays its best
function rate() {
  const i = $('elo'), n = Math.round(+i.value) || 3200, r = Math.max(100, Math.min(3200, n)); i.value = r; W.postMessage({ elo: r > 2850 ? 0 : r });
}
$('elo').onchange = rate;
const modes = () => { $('rate').hidden = $('mode').value !== 'game'; };
$('mode').addEventListener('change', modes); modes(); rate();
$('mode').onchange = e => { W.postMessage({ mode: e.target.value }); W.postMessage({ lost: stream ? 'mode changed' : 'nothing yet' }); if (!stream) W.postMessage({ stop: 'ready' }); };
$('music').onchange = () => {
  keepMusic(quiet()); $('note').textContent = '';
  if (quiet()) { if (hum) hum.pause(); if (navigator.mediaSession) navigator.mediaSession.metadata = null; mix(); } else if (stream) hush(); else mix();
};
mix();
$('flip').onclick = () => W.postMessage({ flip: true });
$('turn').onclick = () => W.postMessage({ turn: true });
document.addEventListener('visibilitychange', () => { W.postMessage({ hidden: document.hidden, at: Date.now() }); if (!document.hidden) { if (screen) screen.play().catch(() => {}); $('pip').play().catch(() => {}); if (stream && hum && !quiet()) hum.play().catch(() => {}); } });
