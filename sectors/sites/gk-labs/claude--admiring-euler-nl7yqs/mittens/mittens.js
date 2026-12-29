{
  'use strict';
  const $ = id => document.getElementById(id), C = window.GKChessCore(false), B = window.Mittens, KEY = 'gk-mittens', NEXT = 10;
  const calm = matchMedia('(prefers-reduced-motion: reduce)'), speak = B.talker(Math.random), reduce = () => calm.matches;
  let { series, game: G, prefs } = B.restore(C, read()), view = 0, sel = '', cursor = '', cat = null, turn = 0, thinking = false, timer = 0, counting = 0, broken = '';

  // ---------- saving ----------
  function read() { try { return localStorage.getItem(KEY); } catch { return null; } }
  function save() { try { localStorage.setItem(KEY, JSON.stringify({ series, prefs, game: G && !G.end ? { you: G.you, round: G.round, moves: G.moves, cp: G.cp } : null })); } catch {} }

  // ---------- the engine ----------
  // one stockfish for the whole visit. a search always ends before the next one starts
  function wake() {
    const w = new Worker('../chess/arena/engines/stockfish.js'); let hear = null, fail = null, dead = null, busy = Promise.resolve();
    const die = e => { dead = e; if (fail) fail(e); };
    w.onerror = e => { e.preventDefault(); die(new Error(e.message || 'the engine did not load')); };
    w.onmessage = e => { if (hear) hear(String(e.data)); };
    const until = (cmds, word, each) => new Promise((ok, no) => {
      if (dead) return no(dead);
      fail = no; hear = l => { if (each) each(l); if (l.startsWith(word)) { hear = fail = null; ok(l); } }; cmds.forEach(c => w.postMessage(c));
    });
    const inTurn = f => { const r = busy.then(f); busy = r.catch(() => {}); return r; };
    const ready = inTurn(() => until(['uci'], 'uciok').then(() => until(['setoption name Hash value 32', 'setoption name MultiPV value ' + B.LINES, 'isready'], 'readyok')));
    const me = {
      up: false, ready, newGame: () => inTurn(() => until(['ucinewgame', 'isready'], 'readyok')), stop: () => w.postMessage('stop'), close: () => w.terminate(),
      go: (pos, ms, want, stale) => inTurn(async () => { if (stale()) return { lines: [], best: '' }; const c = B.collector(), l = await until([pos, 'go movetime ' + ms], 'bestmove', l => c.add(l)); return { lines: c.lines(want), best: l.split(' ')[1] }; })
    };
    ready.then(() => { me.up = true; status(); }, () => {});
    return me;
  }

  // ---------- the endless series ----------
  function deal() {
    stopCount(); turn++; if (cat && thinking) cat.stop(); thinking = false;
    const last = G ? G.you : series.past.length ? series.past[series.past.length - 1].you : 'b';
    G = B.newGame(B.nextSide(prefs.side, last), series.games + 1); view = 0; sel = '';
    say(series.games ? 'again' : 'hello'); if (cat) cat.newGame().catch(() => {}); save(); draw(); go();
  }
  const mine = () => !!G && !G.end && G.moves.length % 2 === (G.you === 'w' ? 0 : 1);
  async function go() {
    if (G.end || mine() || thinking) { status(); return; }
    const me = ++turn; thinking = true; broken = ''; status(); draw();
    try {
      if (!cat) cat = wake();
      const p = B.position(C, G), t0 = performance.now(), before = G.cp;
      const r = await cat.go(B.uciPosition(G), prefs.ms, Math.min(B.LINES, p.legalMoves().length), () => me !== turn); if (me !== turn) return;
      const pick = B.choose(C, p, r.lines, Math.random) || { move: r.best, cp: before };
      const wait = 450 - (performance.now() - t0); if (wait > 0) { await new Promise(ok => setTimeout(ok, wait)); if (me !== turn) return; }
      thinking = false; G.cp = pick.cp;
      if (!B.play(C, G, pick.move)) throw new Error('she tried a move that is not legal: ' + pick.move);
      const kind = B.topic(G, before, pick.cp, Math.random); if (kind) say(kind);
      moved(pick.move, true);
    } catch (e) { if (me !== turn) return; thinking = false; if (cat) cat.close(); cat = null; broken = e.message; draw(); }
  }
  // after any move, by either side
  function moved(uci, slide) {
    view = G.moves.length; sel = '';
    if (G.end) finish(); else save();
    draw(); if (slide) glide(uci); if (!G.end) go();
  }
  function finish() {
    const d = new Date(), z = n => String(n).padStart(2, '0');
    const kept = read(); if (kept) series = B.restore(C, kept).series; // another tab may have finished games too
    B.count(series, G, d.getFullYear() + '.' + z(d.getMonth() + 1) + '.' + z(d.getDate())); save();
    if (prefs.auto) startCount();
  }
  function resign() {
    turn++; if (cat && thinking) cat.stop(); thinking = false;
    G.end = { result: G.you === 'w' ? '0-1' : '1-0', why: 'you resigned' }; say('resign'); finish(); draw();
  }
  function startCount() { stopCount(); counting = NEXT; timer = setInterval(() => { if (document.hidden) return; if (--counting <= 0) deal(); else drawOver(); }, 1000); }
  function stopCount() { clearInterval(timer); counting = 0; }
  function hold() { if (counting) { stopCount(); drawOver(); } }

  // ---------- your moves ----------
  function targets(from) { if (!mine() || !from) return []; return B.position(C, G).legalMoves().map(C.moveUci).filter(u => u.slice(0, 2) === from); }
  function yours(name) { const ch = pieceAt(name); return !!ch && (ch === ch.toUpperCase()) === (G.you === 'w'); }
  function pieceAt(name) { return squares(G.fens[view])[name] || ''; }
  function squares(fen) { const o = {}; fen.split(' ')[0].split('/').forEach((row, r) => { let f = 0; for (const ch of row) if (ch > '0' && ch < '9') f += +ch; else o['abcdefgh'[f++] + (8 - r)] = ch; }); return o; }
  // tries from -> to. true when it was a real move, or is waiting for a promotion choice
  function attempt(from, to, slide) {
    const t = targets(from).filter(u => u.slice(2, 4) === to); if (!t.length) return false;
    if (t.length > 1) promote(t, to, slide); else commit(t[0], slide);
    return true;
  }
  function commit(uci, slide) {
    if (!mine() || !B.play(C, G, uci)) return;
    if (G.end) say(B.outcome(G) === 'win' ? 'loss' : 'draw');
    moved(uci, slide);
  }
  function touch(name) {
    if (view !== G.moves.length) { show(G.moves.length); return; }
    if (!mine()) return;
    if (sel && sel !== name && attempt(sel, name, true)) return;
    sel = sel !== name && yours(name) ? name : ''; draw();
  }
  function promote(t, to, slide) {
    closePromo(); const box = el('div', 'promo'), f = 'abcdefgh'.indexOf(to[0]), c = G.you === 'w' ? f : 7 - f; box.id = 'promo'; box.setAttribute('role', 'group'); box.setAttribute('aria-label', 'promote to');
    box.style.left = c * 12.5 + '%'; box.style.top = 0;
    for (const [k, n] of [['q', 'queen'], ['n', 'knight'], ['r', 'rook'], ['b', 'bishop']]) { const b = el('button'), i = el('img'); b.type = 'button'; b.setAttribute('aria-label', n); i.alt = ''; i.src = art(G.you === 'w' ? k.toUpperCase() : k); b.append(i); b.onclick = () => { closePromo(); commit(t.find(u => u[4] === k), slide); }; box.append(b); }
    $('wrap').append(box); box.firstChild.focus();
  }
  function closePromo() { const p = $('promo'); if (p) p.remove(); }

  // ---------- drawing ----------
  function el(tag, cls, t) { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; }
  function art(ch) { const up = ch.toUpperCase(); return '../chess/pieces/' + (ch === up ? 'w' : 'b') + up + '.svg'; }
  const WORD = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
  const count = plies => { const n = Math.ceil(plies / 2); return n + (n === 1 ? ' move' : ' moves'); };
  function say(kind) { $('says').replaceChildren(...speak(kind).split('*').map((t, i) => i % 2 ? el('em', '', t) : t)); }
  function status() {
    const last = G.sans.length ? G.sans[G.sans.length - 1] : '';
    $('status').textContent = broken ? 'mittens is not answering' : G.end ? 'game ' + G.round + ' is over: ' + G.end.why : thinking ? (cat && cat.up ? 'mittens is thinking' : 'waking her up. the first time downloads about 7 mb') : last ? 'mittens played ' + last + '. your move' : 'your move';
  }
  function draw() {
    const b = $('board'), now = view === G.moves.length, flip = G.you === 'b', map = squares(G.fens[view]), last = view ? G.moves[view - 1] : '', goals = now ? targets(sel).map(u => u.slice(2, 4)) : [];
    const san = view ? G.sans[view - 1] : '', checked = /[+#]/.test(san) ? (view % 2 ? 'k' : 'K') : '';
    if (!b.children.length) for (let i = 0; i < 64; i++) { const s = el('button', 'sq' + ((i + (i >> 3)) & 1 ? ' dark' : '')); s.type = 'button'; b.append(s); }
    if (!cursor) cursor = flip ? 'd7' : 'e2';
    for (let i = 0; i < 64; i++) {
      const e = b.children[i], n = flip ? 63 - i : i, name = 'abcdefgh'[n & 7] + (8 - (n >> 3)), ch = map[name] || '', own = ch && (ch === ch.toUpperCase()) === !flip, goal = goals.includes(name);
      e.dataset.sq = name; e.tabIndex = name === cursor ? 0 : -1;
      e.classList.toggle('last', !!last && (last.slice(0, 2) === name || last.slice(2, 4) === name)); e.classList.toggle('sel', sel === name); e.classList.toggle('check', !!ch && ch === checked); e.classList.toggle('mine', !!own); e.classList.toggle('target', goal);
      e.setAttribute('aria-label', name + (ch ? ', ' + (own ? 'your ' : 'mittens\' ') + WORD[ch.toLowerCase()] : '') + (goal ? ', can move here' : '')); e.setAttribute('aria-pressed', String(sel === name));
      const key = ch + flip + goal; if (e.dataset.k === key) continue; e.dataset.k = key; e.textContent = '';
      if (ch) { const p = el('img', 'piece'); p.alt = ''; p.draggable = false; p.src = art(ch); e.append(p); }
      if (goal) e.append(el('span', 'dot' + (ch ? ' cap' : '')));
      if (!(i & 7)) e.append(el('span', 'coord rank', name[1])); if (i > 55) e.append(el('span', 'coord file', name[0]));
    }
    b.classList.toggle('waiting', !mine() || !now); if (!mine() || !now) closePromo();
    $('you-side').textContent = flip ? 'black' : 'white'; $('round').textContent = 'game ' + G.round + ' of infinity';
    drawTaken(map, flip); drawMoves(); drawOver(); drawSeries(); status();
    $('nav-first').disabled = $('nav-prev').disabled = !view; $('nav-last').disabled = $('nav-next').disabled = now; $('resign').disabled = !!G.end;
  }
  function drawTaken(map, flip) {
    const full = { p: 8, n: 2, b: 2, r: 2, q: 1 }, worth = { p: 1, n: 3, b: 3, r: 5, q: 9 }, have = {}; let edge = 0;
    for (const s in map) have[map[s]] = (have[map[s]] || 0) + 1;
    for (const k in worth) edge += worth[k] * ((have[k.toUpperCase()] || 0) - (have[k] || 0));
    // a side's missing pieces, shown next to whoever took them
    [['taken-top', flip ? 'b' : 'w'], ['taken-bottom', flip ? 'w' : 'b']].forEach(([id, lost]) => {
      const box = $(id), up = edge * (lost === 'b' ? 1 : -1); box.textContent = '';
      for (const k of 'qrbnp') { const ch = lost === 'w' ? k.toUpperCase() : k; for (let i = have[ch] || 0; i < full[k]; i++) { const m = el('img'); m.src = art(ch); m.alt = ''; box.append(m); } }
      if (up > 0) box.append(el('span', 'adv', '+' + up));
    });
  }
  function drawMoves() {
    const l = $('movelist'), key = G.round + ':' + G.sans.length + ':' + G.you;
    if (l.dataset.k !== key) {
      l.dataset.k = key; l.textContent = '';
      for (let n = 0; n < G.sans.length; n += 2) { const li = el('li'); li.append(el('span', 'mv-n', n / 2 + 1)); for (let j = n; j < n + 2; j++) { if (j >= G.sans.length) { li.append(el('span')); continue; } const m = el('button', 'mv', G.sans[j]); m.type = 'button'; m.dataset.v = j + 1; li.append(m); } l.append(li); }
      if (!G.sans.length) { const li = el('li'); li.append(el('span')); const e = el('span', 'mv-n', 'no moves yet'); e.style.gridColumn = '2 / 4'; li.append(e); l.append(li); }
    }
    l.querySelectorAll('.mv').forEach(m => m.setAttribute('aria-current', String(+m.dataset.v === view)));
    const c = l.querySelector('[aria-current="true"]'); if (!c) l.scrollTop = 0; else if (c.offsetTop < l.scrollTop) l.scrollTop = c.offsetTop; else if (c.offsetTop + c.offsetHeight > l.scrollTop + l.clientHeight) l.scrollTop = c.offsetTop + c.offsetHeight - l.clientHeight;
  }
  function drawOver() {
    $('broken').hidden = !broken; $('broken-sub').textContent = broken ? (location.protocol === 'file:' ? 'browsers block the engine on pages opened from disk. serve the folder instead.' : broken + '. your game is safe.') : '';
    $('over').hidden = !G.end; if (!G.end) return;
    const o = B.outcome(G); $('over-title').textContent = o === 'win' ? 'you beat mittens' : o === 'loss' ? 'mittens wins' : 'a draw';
    $('over-sub').textContent = G.end.why + ', ' + count(G.moves.length); $('next').textContent = counting ? 'next game (' + counting + ')' : 'next game'; $('look').hidden = !counting;
  }
  function drawSeries() {
    const s = series, r = Math.abs(s.run); for (const k of ['win', 'draw', 'loss']) $('n-' + k).textContent = s[k];
    $('run').textContent = !s.games ? 'the score is kept for as long as you keep playing.' : (r > 1 ? (s.run > 0 ? 'you have won ' : 'she has won ') + r + ' in a row. ' : '') + 'longest game: ' + count(s.longest * 2) + '.';
    $('copy').disabled = !s.past.length; $('wipe').hidden = !s.games; $('past-note').textContent = !s.games ? 'none yet. they show up here, ready to copy.' : s.games > s.past.length ? 'the last ' + s.past.length + ' of ' + s.games + ' games.' : '';
    const l = $('past'), key = s.games + ':' + s.past.length; if (l.dataset.k === key) return; l.dataset.k = key; l.textContent = '';
    s.past.map((p, i) => [p, i]).reverse().forEach(([p, i]) => { const o = B.outcome({ you: p.you, end: p }), li = el('li'), c = el('button', 'btn', 'copy'); c.type = 'button'; c.dataset.i = i; c.setAttribute('aria-label', 'copy game ' + p.round); li.append(el('b', o, o === 'win' ? 'won' : o === 'loss' ? 'lost' : 'draw'), el('span', '', 'game ' + p.round + ', you had ' + (p.you === 'w' ? 'white' : 'black') + ', ' + p.why + ', ' + count(p.sans ? p.sans.split(' ').length : 0)), c); l.append(li); });
  }
  function glide(uci) {
    if (reduce()) return; const run = (from, to) => {
      const a = $('board').querySelector('[data-sq="' + from + '"]'), b = $('board').querySelector('[data-sq="' + to + '"]'), p = b.querySelector('.piece'); if (!p) return;
      const x = a.getBoundingClientRect(), y = b.getBoundingClientRect(); b.style.zIndex = 5; p.animate([{ transform: 'translate(' + (x.left - y.left) + 'px,' + (x.top - y.top) + 'px)' }, { transform: 'none' }], { duration: 160, easing: 'cubic-bezier(.2,.7,.2,1)' }).finished.catch(() => {}).then(() => { b.style.zIndex = ''; });
    };
    run(uci.slice(0, 2), uci.slice(2, 4)); const s = G.sans[G.sans.length - 1], r = uci[1]; if (s.startsWith('O-O-O')) run('a' + r, 'd' + r); else if (s.startsWith('O-O')) run('h' + r, 'f' + r);
  }
  function show(v) { hold(); view = Math.max(0, Math.min(G.moves.length, v)); sel = ''; draw(); }

  // ---------- input ----------
  const board = $('board'); let drag = null;
  const under = e => { const t = document.elementFromPoint(e.clientX, e.clientY), s = t && t.closest('#board .sq'); return s ? s.dataset.sq : ''; };
  function drop() { if (!drag) return; if (drag.ghost) drag.ghost.remove(); if (drag.img) drag.img.classList.remove('lifted'); drag = null; }
  board.addEventListener('pointerdown', e => {
    const s = e.target.closest('.sq'); if (!s || e.button || drag) return; const name = s.dataset.sq; cursor = name; closePromo();
    if (view === G.moves.length && mine() && yours(name) && sel !== name) { sel = name; draw(); drag = { id: e.pointerId, name, x: e.clientX, y: e.clientY, img: s.querySelector('.piece') }; }
    else if (view === G.moves.length && mine() && sel === name) drag = { id: e.pointerId, name, x: e.clientX, y: e.clientY, img: s.querySelector('.piece'), again: true };
    else touch(name);
  });
  addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.ghost) { if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return; drag.ghost = drag.img.cloneNode(); drag.ghost.className = 'drag-ghost'; document.body.append(drag.ghost); drag.img.classList.add('lifted'); }
    drag.ghost.style.left = e.clientX + 'px'; drag.ghost.style.top = e.clientY + 'px';
  });
  addEventListener('pointerup', e => { if (!drag || e.pointerId !== drag.id) return; const d = drag, to = under(e); drop(); if (d.ghost) { if (to && to !== d.name) attempt(d.name, to, false); } else if (d.again) { sel = ''; draw(); } });
  addEventListener('pointercancel', drop);
  board.addEventListener('click', e => { const s = e.target.closest('.sq'); if (s && e.detail === 0) { cursor = s.dataset.sq; touch(cursor); } }); // keyboard and screen readers
  board.addEventListener('keydown', e => {
    const d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -8, ArrowDown: 8 }[e.key]; if (!d) return; e.preventDefault(); e.stopPropagation();
    const i = [...board.children].indexOf(e.target.closest('.sq')), n = i + d; if (n < 0 || n > 63 || (Math.abs(d) === 1 && n >> 3 !== i >> 3)) return;
    board.children[i].tabIndex = -1; board.children[n].tabIndex = 0; board.children[n].focus(); cursor = board.children[n].dataset.sq;
  });
  addEventListener('keydown', e => { if (e.key === 'Escape') { closePromo(); drop(); sel = ''; draw(); } else if (!/^(SELECT|INPUT)$/.test(e.target.tagName)) { if (e.key === 'ArrowLeft') show(view - 1); else if (e.key === 'ArrowRight') show(view + 1); } });
  $('nav-first').onclick = () => show(0); $('nav-prev').onclick = () => show(view - 1); $('nav-next').onclick = () => show(view + 1); $('nav-last').onclick = () => show(1e9);
  $('movelist').onclick = e => { const m = e.target.closest('.mv'); if (m) show(+m.dataset.v); };
  $('next').onclick = deal; $('look').onclick = hold; $('retry').onclick = () => { broken = ''; go(); draw(); };
  // buttons that throw something away need a second press within 3 seconds
  function twice(b, ask, act) { const t = b.textContent; let off = 0; const calmDown = () => { clearTimeout(off); off = 0; b.textContent = t; b.classList.remove('armed'); }; b.onclick = () => { if (off) { calmDown(); act(); } else { b.textContent = ask; b.classList.add('armed'); off = setTimeout(calmDown, 3000); } }; }
  twice($('resign'), 'sure?', () => { if (!G.end) resign(); });
  twice($('wipe'), 'erase the score and games?', () => { series = B.newSeries(); $('past').dataset.k = ''; G.round = 1; save(); if (G.end) deal(); else draw(); });
  async function copy(b, t) { const was = b.textContent; if (b.dataset.busy) return; b.dataset.busy = 1; try { await navigator.clipboard.writeText(t); b.textContent = 'copied'; } catch { b.textContent = 'copying is blocked here'; } setTimeout(() => { b.textContent = was; delete b.dataset.busy; }, 1500); }
  $('copy').onclick = e => copy(e.currentTarget, series.past.map(B.pgn).join('\n')); $('past').onclick = e => { const b = e.target.closest('button'); if (b) copy(b, B.pgn(series.past[+b.dataset.i])); };
  const form = $('prefs'); form.side.value = prefs.side; form.ms.value = prefs.ms; form.auto.checked = prefs.auto; form.onsubmit = e => e.preventDefault();
  form.onchange = e => {
    prefs = { side: form.side.value, ms: +form.ms.value, auto: form.auto.checked }; save();
    // a new colour starts now if you haven't moved yet, otherwise from the next game
    if (e.target.name === 'side' && !G.end && G.moves.length < (G.you === 'w' ? 1 : 2) && prefs.side !== 'swap' && prefs.side !== G.you) deal();
    if (e.target.name === 'auto' && G.end) { if (prefs.auto) startCount(); else stopCount(); drawOver(); }
  };

  // on narrow screens the result goes right under the board, where you're looking
  const narrow = matchMedia('(max-width: 1100px)'), place = () => { for (const id of ['over', 'broken']) if (narrow.matches) $('wrap').after($(id)); else $('movelist').before($(id)); };
  narrow.addEventListener('change', place); place();

  // ---------- start ----------
  function start() {
    // load her right away, so the first reply is quick
    cat = wake(); const c = cat; c.ready.catch(e => { if (cat === c && !thinking) { cat.close(); cat = null; broken = e.message; draw(); } });
    if (G) { view = G.moves.length; say('again'); draw(); go(); } else deal();
  }
  start();
}
