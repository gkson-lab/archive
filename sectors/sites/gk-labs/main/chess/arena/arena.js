{
  'use strict';
  const $ = id => document.getElementById(id), C = window.GKChessCore(false), M = window.Match, KEY = 'axiom-arena';
  const PICKS = ['bot-a', 'bot-b', 'ms', 'games'];
  let run = 0, on = false, engines = {}, G = null, view = 0, past = [], score = null;

  // ---------- engines ----------
  // each bot is {newGame(), go(moves, ms) -> {move, cp, depth}, close()}
  function axiom(id) {
    const w = new Worker('worker.js'); let n = 0, fail = null; const wait = {};
    const ready = new Promise((ok, no) => {
      fail = no;
      w.onmessage = e => { const d = e.data; if (d.ready) ok(); else if (d.id && wait[d.id]) { const f = wait[d.id]; delete wait[d.id]; d.error ? f.no(new Error(d.error)) : f.ok(d); } else if (d.error) no(new Error(d.error)); };
      w.onerror = e => { e.preventDefault(); const err = new Error(e.message || 'the engine did not load'); no(err); for (const k in wait) wait[k].no(err); };
    });
    w.postMessage({ cmd: 'load', name: id });
    return { ready, newGame: async () => w.postMessage({ cmd: 'new' }), go: (moves, ms) => new Promise((ok, no) => { wait[++n] = { ok, no }; w.postMessage({ cmd: 'go', id: n, moves, ms }); }), close: () => { w.terminate(); fail(new Error('stopped')); } };
  }
  function stockfish(elo) {
    const w = new Worker('engines/stockfish.js'); let hear = null, bad = null, cp = 0, depth = 0;
    const until = (cmds, word) => new Promise((ok, no) => { bad = no; hear = l => { if (l.startsWith(word)) { hear = null; ok(l); } }; cmds.forEach(c => w.postMessage(c)); });
    w.onerror = e => { e.preventDefault(); if (bad) bad(new Error(e.message || 'stockfish did not load')); };
    w.onmessage = e => { const l = String(e.data), s = l.match(/^info .*?\bdepth (\d+).* score (cp|mate) (-?\d+)/); if (s) { depth = +s[1]; cp = s[2] === 'cp' ? +s[3] : +s[3] > 0 ? 31000 - s[3] * 2 : -31000 - s[3] * 2; } if (hear) hear(l); };
    const ready = until(['uci'], 'uciok').then(() => until(['setoption name Hash value 16', ...(elo ? ['setoption name UCI_LimitStrength value true', 'setoption name UCI_Elo value ' + elo] : []), 'isready'], 'readyok'));
    return { ready, newGame: () => until(['ucinewgame', 'isready'], 'readyok'), go: async (moves, ms) => { const l = await until(['position startpos moves ' + moves.join(' '), 'go movetime ' + ms], 'bestmove'); return { move: l.split(' ')[1], cp, depth }; }, close: () => { w.terminate(); if (bad) bad(new Error('stopped')); } };
  }
  function closeAll() { for (const k in engines) engines[k].close(); engines = {}; }

  // ---------- a match ----------
  async function match(a, b, ms, total) {
    const me = ++run, stale = () => me !== run; on = true; past = []; score = { a, b, w: 0, d: 0, l: 0, total }; buttons(); drawPast(); drawScore();
    try {
      say('loading ' + a.name + (a === b ? '' : ' and ' + b.name));
      const mk = x => x.id.startsWith('sf') ? stockfish(x.elo) : axiom(x.id);
      engines = { a: mk(a), b: mk(b) }; await Promise.all([engines.a.ready, engines.b.ready]); if (stale()) return;
      const order = M.shuffled(Math.random);
      for (let n = 0; n < total; n++) {
        const { opening, firstIsWhite } = M.pairing(order, n), side = firstIsWhite ? ['a', 'b'] : ['b', 'a'];
        await Promise.all([engines.a.newGame(), engines.b.newGame()]); if (stale()) return;
        G = { white: (firstIsWhite ? a : b).name, black: (firstIsWhite ? b : a).name, opening: opening[0], round: n + 1, ms, moves: [], sans: [], fens: [C.START_FEN], info: [], end: null, flip: !firstIsWhite, date: today() }; view = 0;
        opening[1].split(' ').forEach(u => play(u, null)); draw();
        while (!(G.end = M.ending(C, G.moves))) {
          say('game ' + (n + 1) + ' of ' + total + '. ' + (G.moves.length % 2 ? G.black : G.white) + ' is thinking');
          const mine = G.moves.length % 2, r = await engines[side[mine]].go(G.moves, ms); if (stale()) return;
          if (!play(r.move, r)) throw new Error((mine ? G.black : G.white) + ' sent a move that is not legal: ' + r.move);
          draw();
        }
        const pts = G.end.result === '1/2-1/2' ? 0 : (G.end.result === '1-0') === firstIsWhite ? 1 : -1;
        score[pts > 0 ? 'w' : pts < 0 ? 'l' : 'd']++; past.push({ ...G, result: G.end.result, fens: null, info: null }); draw(); drawScore(); drawPast();
        if (n + 1 < total) await new Promise(r => setTimeout(r, ms < 300 ? 300 : 1500)); if (stale()) return;
      }
      finish('match over');
    } catch (e) { if (!stale()) finish('the match stopped: ' + e.message); }
  }
  function finish(t) { run++; on = false; closeAll(); buttons(); say(t); drawScore(); }
  function play(uci, info) {
    const p = C.buildPos(null, G.moves), m = uci && p.findUci(uci); if (!m) return false;
    const san = p.san(m, p.legalMoves()), follow = view === G.moves.length; p.make(m);
    G.moves.push(uci); G.sans.push(san); G.fens.push(p.fen()); G.info.push(info); if (follow) view = G.moves.length; return true;
  }
  function today() { const d = new Date(), z = n => String(n).padStart(2, '0'); return d.getFullYear() + '.' + z(d.getMonth() + 1) + '.' + z(d.getDate()); }

  // ---------- drawing ----------
  function say(t) { $('status').textContent = t; }
  function el(tag, cls, t) { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; }
  function points(cp) { return Math.abs(cp) > 30000 ? 'M' + Math.max(1, Math.ceil((31000 - Math.abs(cp)) / 2)) : (Math.abs(cp) / 100).toFixed(1); }
  function draw() {
    const b = $('board'); if (!b.children.length) for (let i = 0; i < 64; i++) b.append(el('div', 'sq' + ((i + (i >> 3)) & 1 ? ' dark' : '')));
    const g = G || { fens: [C.START_FEN], moves: [], sans: [], info: [], flip: false, white: M.bot($('bot-a').value).name, black: M.bot($('bot-b').value).name };
    const flip = g.flip, last = view ? g.moves[view - 1] : ''; let sq = 0;
    for (const ch of g.fens[view].split(' ')[0].replace(/\//g, '').replace(/\d/g, n => '.'.repeat(n))) {
      const r = sq >> 3, c = sq & 7, name = 'abcdefgh'[c] + (8 - r), e = b.children[flip ? 63 - sq : sq], up = ch.toUpperCase(), key = ch + flip; sq++;
      e.classList.toggle('last', !!last && (last.slice(0, 2) === name || last.slice(2, 4) === name));
      if (e.dataset.k === key) continue; e.dataset.k = key; e.textContent = '';
      if (ch !== '.') { const i = el('img', 'piece'); i.alt = ''; i.src = '../pieces/' + (ch === up ? 'w' : 'b') + up + '.svg'; e.append(i); }
      if (c === (flip ? 7 : 0)) e.append(el('span', 'coord rank', 8 - r));
      if (r === (flip ? 0 : 7)) e.append(el('span', 'coord file', 'abcdefgh'[c]));
    }
    b.setAttribute('aria-label', 'chess board, ' + (view ? 'after ' + g.sans[view - 1] : 'starting position'));
    // the bar shows the score from the bot that just moved
    let k = view - 1; while (k >= 0 && !g.info[k]) k--;
    const i = g.info[k], cp = i ? (k % 2 ? -i.cp : i.cp) : 0, w = 1 / (1 + Math.pow(10, -cp / 400)), num = $('evalbar-num');
    $('evalbar').classList.toggle('flipped', flip); $('evalbar-fill').style.height = w * 100 + '%'; num.textContent = i ? points(i.cp) : '';
    num.className = 'evalbar-num' + ((w < .5) !== flip ? ' top' : ''); num.style.color = w < .5 ? '#ece9e2' : '#1a1a1f'; $('evalbar').setAttribute('aria-label', i ? 'evaluation, ' + (cp < 0 ? 'black' : 'white') + ' ahead by ' + points(cp) : 'evaluation');
    const depth = s => { for (let j = view - 1; j >= 0; j--) if (j % 2 === s && g.info[j]) return 'depth ' + g.info[j].depth; return ''; };
    [['top', flip ? 0 : 1], ['bottom', flip ? 1 : 0]].forEach(([p, s]) => { $('name-' + p).textContent = (s ? g.black : g.white) + (s ? ', black' : ', white'); $('info-' + p).textContent = depth(s); });
    $('nav-first').disabled = $('nav-prev').disabled = !view; $('nav-last').disabled = $('nav-next').disabled = view === g.moves.length;
    if (!G) return;
    $('game-title').textContent = 'game ' + G.round + (score ? ' of ' + score.total : ''); $('game-sub').textContent = G.end ? G.end.result.replace('1/2-1/2', 'draw') + ', ' + G.end.why + '. ' + G.opening : G.opening;
    const l = $('movelist'), y = l.scrollTop; l.textContent = '';
    for (let n = 0; n < G.sans.length; n += 2) {
      const li = el('li'); li.append(el('span', 'mv-n', n / 2 + 1));
      for (let j = n; j < n + 2; j++) { if (j >= G.sans.length) { li.append(el('span')); continue; } const bt = el('button', 'mv', G.sans[j]); bt.type = 'button'; bt.dataset.k = j + 1; bt.setAttribute('aria-current', String(view === j + 1)); li.append(bt); }
      l.append(li);
    }
    l.scrollTop = view === G.moves.length ? l.scrollHeight : y;
  }
  function drawScore() {
    const s = $('score'); s.textContent = ''; if (!score) return; const { a, b, w, d, l } = score, n = w + d + l, f = x => String(x).replace('.5', '½').replace(/^0½/, '½');
    const row = el('p', 'tally'); [[a, w + d / 2], [b, l + d / 2]].forEach(([x, p]) => { const t = el('span', '', x.name + ' '); t.append(el('b', '', f(p))); row.append(t); }); s.append(row);
    if (n) s.append(el('p', 'sub', a.name + ': ' + w + ' won, ' + d + ' drawn, ' + l + ' lost.' + (!on && n < 20 ? ' play 20 or more games before deciding which one is stronger.' : '')));
  }
  function drawPast() {
    $('past').hidden = !past.length; const l = $('list'); l.textContent = '';
    past.slice().reverse().forEach(g => { const li = el('li'); li.append(el('b', '', g.result.replace('1/2-1/2', '½-½')), el('span', '', g.white + ' v ' + g.black), el('span', '', g.end.why + ', ' + Math.ceil(g.moves.length / 2) + ' moves, ' + g.opening)); l.append(li); });
  }
  function buttons() { $('go').textContent = on ? 'stop' : 'start'; PICKS.concat('swap').forEach(i => { $(i).disabled = on; }); }
  function notes() { $('note-a').textContent = M.bot($('bot-a').value).note; $('note-b').textContent = M.bot($('bot-b').value).note; if (!G) draw(); }
  function go(v) { if (!G) return; view = Math.max(0, Math.min(G.moves.length, v)); draw(); }

  // ---------- start ----------
  function start(saved) {
    for (const id of ['bot-a', 'bot-b']) $(id).append(...[['axiom', M.BOTS.filter(b => !b.id.startsWith('sf'))], ['stockfish', M.BOTS.filter(b => b.id.startsWith('sf'))]].map(([t, l]) => { const g = document.createElement('optgroup'); g.label = t; g.append(...l.map(b => new Option(b.name, b.id))); return g; }));
    let p = {}; try { p = JSON.parse(localStorage.getItem(KEY)) || {}; } catch {}
    p = { 'bot-a': 'net8', 'bot-b': 'classic', ms: '300', games: '10', ...p, ...(saved && saved.picks) };
    PICKS.forEach(i => { const s = $(i), old = s.value; s.value = p[i]; if (!s.value) s.value = old; });
    if (saved && saved.score) { past = saved.past; score = { ...saved.score, a: M.bot(saved.score.a), b: M.bot(saved.score.b) }; drawPast(); drawScore(); say('the page was updated, so the match stopped'); }
    notes(); draw();
    const picks = () => Object.fromEntries(PICKS.map(i => [i, $(i).value]));
    PICKS.forEach(i => $(i).addEventListener('change', () => { try { localStorage.setItem(KEY, JSON.stringify(picks())); } catch {} notes(); }));
    $('swap').onclick = () => { const a = $('bot-a').value; $('bot-a').value = $('bot-b').value; $('bot-b').value = a; $('bot-a').dispatchEvent(new Event('change')); };
    $('setup').onsubmit = e => { e.preventDefault(); if (on) finish('stopped'); else { $('score').scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); match(M.bot($('bot-a').value), M.bot($('bot-b').value), +$('ms').value, +$('games').value); } };
    $('nav-first').onclick = () => go(0); $('nav-prev').onclick = () => go(view - 1); $('nav-next').onclick = () => go(view + 1); $('nav-last').onclick = () => go(1e9);
    $('movelist').onclick = e => { const b = e.target.closest('.mv'); if (b) go(+b.dataset.k); };
    addEventListener('keydown', e => { if (/^(SELECT|INPUT)$/.test(e.target.tagName)) return; if (e.key === 'ArrowLeft') go(view - 1); else if (e.key === 'ArrowRight') go(view + 1); });
    $('copy').onclick = async () => { const t = past.map(M.pgn).join('\n'); try { await navigator.clipboard.writeText(t); $('copy').textContent = 'copied'; } catch { $('copy').textContent = 'copying is blocked here'; } setTimeout(() => { $('copy').textContent = 'copy all games'; }, 2000); };
    window.claude?.hot?.snapshot?.(() => ({ picks: picks(), past, score: score && { ...score, a: score.a.id, b: score.b.id } }));
  }
  window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data);
}
