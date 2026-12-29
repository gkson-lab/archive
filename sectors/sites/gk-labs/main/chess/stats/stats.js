/* axiom statistics page. lichess gives the live game; stats.json (every game, estimates, nets, log) and axiom.json (training)
   come from the machine axiom plays on, a few minutes behind. the nets themselves run here, see net.js */
(function () {
  'use strict';
  var USER = 'axiom-engine', API = 'https://lichess.org/', BASE = 'https://raw.githubusercontent.com/gkson-lab/gkson-lab/axiom-data/';
  var C = window.GKChessCore(false), Net = window.AxiomNet, $ = function (id) { return document.getElementById(id); };
  var WHITE = [143, 211, 255], BLACK = [245, 158, 76], LINES = ['#c9a37a', '#c79bff', '#5fc98c', '#ff7aa2', '#f2c94c', '#6ea8ff'], still = matchMedia('(prefers-reduced-motion: reduce)');
  var ENDS = { mate: 'checkmate', resign: 'resignation', outoftime: 'out of time', timeout: 'opponent left', stalemate: 'stalemate', draw: 'draw', cheat: 'stopped by lichess', variantEnd: 'variant end' };
  var D = null, T = null, nets = {}, cur = null, G = null, view = 0, pinned = false, neuron = null, X = null, stream = null;
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function sum(a) { return a.reduce(function (x, y) { return x + y; }, 0); }
  function avg(a) { return a.length ? sum(a) / a.length : null; }
  function sg(v, d) { return (v > 0 ? '+' : v < 0 ? '-' : '') + Math.abs(v).toFixed(d == null ? 2 : d); }
  function big(n) { return n >= 1e12 ? (n / 1e12).toFixed(2) + ' trillion' : n >= 1e9 ? (n / 1e9).toFixed(2) + ' billion' : n >= 1e6 ? (n / 1e6).toFixed(1) + ' million' : Math.round(n).toLocaleString(); }
  function dash(v, f) { return v == null || v !== v ? 'not known yet' : f ? f(v) : v; }
  function ago(t) { var s = Math.max(0, (Date.now() - t) / 1000); return s < 90 ? 'just now' : s < 5400 ? Math.round(s / 60) + ' min ago' : s < 129600 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' days ago'; }
  function when(t) { return new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); }
  function get(u, as, h) { return fetch(u, { headers: h || {} }).then(function (r) { if (!r.ok) throw new Error(r.status); return r[as](); }); }
  function html(id, h) { var e = $(id); if (e._h !== h) e.innerHTML = e._h = h; }
  function nums(id, l) { html(id, l.map(function (x) { return '<div><dt>' + esc(x[0]) + '</dt><dd>' + esc(x[1]) + '</dd></div>'; }).join('')); }

  // ---------- charts ----------
  // series: {v: numbers or null, x: optional positions, color, dots, dash, width}
  var charts = {};
  function chart(id, series, o) {
    charts[id] = function () { chart(id, series, o); };
    var el = $(id), W = Math.max(280, el.clientWidth || 1000), H = o.h || (W < 600 ? 210 : 270), L = 56, R = 14, P = 12, all = [].concat.apply([], series.map(function (s) { return s.v; })).filter(function (v) { return v != null; });
    if (!all.length) { el.innerHTML = '<p class="sub">' + esc(o.empty || 'nothing to draw yet.') + '</p>'; return; }
    var lo = o.lo != null ? o.lo : Math.min.apply(0, all), hi = o.hi != null ? o.hi : Math.max.apply(0, all), pad = o.lo != null ? 0 : (hi - lo) * .08 || o.pad || 1; lo -= pad; hi += pad;
    var xs = series.map(function (s) { return s.x || s.v.map(function (_, i) { return i; }); }), flat = [].concat.apply([], xs), a = o.x ? o.x[0] : Math.min.apply(0, flat), b = o.x ? o.x[1] : Math.max.apply(0, flat);
    var fx = function (x) { return b > a ? L + (W - L - R) * (x - a) / (b - a) : (L + W) / 2; }, fy = function (v) { return P + (H - 2 * P) * (hi - Math.max(lo, Math.min(hi, v))) / (hi - lo); };
    var h = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(o.label) + '">';
    for (var g = 0; g <= 4; g++) { var v = lo + (hi - lo) * g / 4; h += '<line class="grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + fy(v) + '" y2="' + fy(v) + '"/><text x="' + (L - 8) + '" y="' + (fy(v) + 4) + '" text-anchor="end">' + esc(o.fmt(v)) + '</text>'; }
    if (o.mark != null) h += '<line x1="' + fx(o.mark) + '" x2="' + fx(o.mark) + '" y1="' + P + '" y2="' + (H - P) + '" stroke="var(--edge)"/>';
    series.forEach(function (s, k) {
      if (s.dots) { s.v.forEach(function (v, i) { if (v != null) h += '<circle cx="' + fx(xs[k][i]).toFixed(1) + '" cy="' + fy(v).toFixed(1) + '" r="' + (s.r || 3.5) + '" fill="' + s.color + '"' + (s.faint ? ' opacity=".45"' : '') + '><title>' + esc(o.tip ? o.tip(s, i, v) : v) + '</title></circle>'; }); return; }
      var d = '', pen = false; s.v.forEach(function (v, i) { if (v == null) { if (!s.join) pen = false; return; } d += (pen ? 'L' : 'M') + fx(xs[k][i]).toFixed(1) + ' ' + fy(v).toFixed(1); pen = true; });
      h += '<path d="' + d + '" fill="none" stroke="' + s.color + '" stroke-width="' + (s.width || 2) + '" stroke-linejoin="round"' + (s.dash ? ' stroke-dasharray="5 4"' : '') + '/>';
    });
    el.innerHTML = h + '</svg><p class="axis"><span>' + esc(o.x0) + '</span><span>' + esc(o.x1) + '</span></p>';
    el.onclick = o.pick ? function (e) { var r = el.querySelector('svg').getBoundingClientRect(), x = (e.clientX - r.left) * W / r.width; if (x > L - 10) o.pick(Math.round(a + (b - a) * (x - L) / (W - L - R))); } : null; el.style.cursor = o.pick ? 'pointer' : '';
  }
  function legend(id, l) { html(id, l.map(function (x) { return '<li style="--c:' + x[1] + '"' + (x[2] ? ' class="spot"' : '') + '>' + esc(x[0]) + '</li>'; }).join('')); }

  // ---------- the game on the board ----------
  function live(m) { var s = m.status && m.status.name || m.status; return !s || s === 'started' || s === 'created'; } // the stream leaves the status out while a game is on
  function name(p) { return p.user ? p.user.name : p.aiLevel ? 'stockfish level ' + p.aiLevel : 'anonymous'; }
  function push(u) {
    var p = G.pos; if (!p.findUci(u)) u = { e1h1: 'e1g1', e1a1: 'e1c1', e8h8: 'e8g8', e8a8: 'e8c8' }[u]; // lichess may write castling as king takes rook
    var m = u && p.findUci(u); if (!m) return false;
    var tail = view === G.moves.length; G.sans.push(p.san(m, p.legalMoves())); p.make(m); G.moves.push(u); G.fens.push(p.fen()); if (tail) view = G.moves.length; return true;
  }
  function pushSan(s) { var l = G.pos.legalMoves(), z = s.replace(/[+#]/g, ''); for (var i = 0; i < l.length; i++) if (G.pos.san(l[i], l).replace(/[+#]/g, '') === z) return push(C.moveUci(l[i])); return false; }
  function show(m, at) {
    var w = m.players.white; G = { id: m.id, m: m, pos: C.buildPos(null, []), moves: [], sans: [], fens: [C.START_FEN], over: !live(m), white: !!(w.user && w.user.id === USER), evals: {} }; view = 0;
    (m.moves ? m.moves.split(' ') : []).every(pushSan); if (at != null) view = Math.max(0, Math.min(G.moves.length, at)); draw();
  }
  function follow(id) {
    if (stream) stream.abort(); var ctl = stream = new AbortController();
    fetch(API + 'api/stream/game/' + id, { signal: ctl.signal }).then(function (r) {
      if (!r.ok) throw new Error(r.status); var rd = r.body.getReader(), dec = new TextDecoder(), buf = '', n = 0;
      return (function next() { return rd.read().then(function (x) {
        if (x.done) return; buf += dec.decode(x.value, { stream: true }); var ls = buf.split('\n'), was = G && G.moves.length; buf = ls.pop();
        ls.forEach(function (l) { if (!l.trim() || !G || G.id !== id) return; var d = JSON.parse(l); if (d.players) { G.m.status = d.status; G.m.winner = d.winner; G.over = !live(d); } else if (d.lm && ++n > G.moves.length) push(d.lm); });
        if (G && G.id === id && (G.over || G.moves.length !== was)) draw(); return next();
      }); })();
    }).catch(function () {}).then(function () { if (stream === ctl) { stream = null; setTimeout(refresh, 2500); } });
  }
  var asking = false;
  function refresh() {
    if (asking || pinned || stream && G && !G.over) return; asking = true;
    get(API + 'api/user/' + USER + '/current-game', 'json', { Accept: 'application/json' }).then(function (m) {
      if (pinned) return; if (!G || G.id !== m.id) show(m); else if (G.over !== !live(m)) { G.over = !live(m); G.m = m; draw(); }
      if (!G.over && !stream) follow(m.id);
    }).catch(function () { if (!G) $('status').textContent = 'lichess isn\'t answering. trying again.'; }).then(function () { asking = false; });
  }
  function pick(id) {
    pinned = true; if (stream) { var s = stream; stream = null; s.abort(); }
    get(API + 'game/export/' + id + '?clocks=false&evals=false', 'json', { Accept: 'application/json' }).then(function (m) { show(m, 1e4); $('brain').scrollIntoView({ behavior: still.matches ? 'auto' : 'smooth' }); }).catch(function () { pinned = false; $('status').textContent = 'couldn\'t load that game from lichess.'; });
  }

  // ---------- the net ----------
  function net() { return nets[cur]; }
  function loadNets() {
    var l = D.nets.filter(function (n) { return n.file; });
    l.forEach(function (n) { if (n.name in nets) return; nets[n.name] = null; get(BASE + n.file, 'arrayBuffer').then(function (b) { nets[n.name] = new Net(b, n.hidden, n.sets); draw(); }).catch(function () { delete nets[n.name]; }); });
    var newest = l.length && l[l.length - 1].name; if (!cur || cur === loadNets.newest) cur = newest; loadNets.newest = newest;
    html('netpick', l.map(function (n) { return '<button type="button" class="chip" data-net="' + esc(n.name) + '" aria-pressed="' + (n.name === cur) + '">net ' + esc(n.name) + (n.name === newest ? ', newest' : '') + '</button>'; }).join(''));
  }
  function evals(n) { // that net's score after every move, in pawns from white's side
    var v = G.evals[n] || (G.evals[n] = []); while (v.length < G.fens.length) { var f = G.fens[v.length], s = nets[n].eval(f); v.push((f.split(' ')[1] === 'b' ? -s : s) / 100); } return v;
  }
  function draw() {
    if (!G) return; var m = G.m, w = m.players.white, b = m.players.black, last = G.moves[view - 1];
    $('status').textContent = pinned ? 'showing an earlier game' : G.over ? 'not playing right now. showing the last game.' : 'live: playing ' + name(G.white ? b : w);
    html('b-top', esc(name(G.white ? b : w))); html('b-bottom', esc(name(G.white ? w : b)));
    html('at', (view ? Math.ceil(view / 2) + (view % 2 ? '. ' : '... ') + esc(G.sans[view - 1]) : 'start') + ' of ' + Math.ceil(G.moves.length / 2) + ' moves' + (pinned ? ' <button type="button" class="chip" id="golive">back to live</button>' : ''));
    $('nav-first').disabled = $('nav-prev').disabled = !view; $('nav-last').disabled = $('nav-next').disabled = view === G.moves.length;
    X = net() ? net().explain(G.fens[view]) : null; board(last); if (!X) { $('verdict').textContent = D ? 'loading the net.' : ''; return; }
    var p = 1 / (1 + Math.exp(-X.score / 400)), t = X.score / 100, h = 'at a glance, net ' + esc(cur) + ' thinks ' + (Math.abs(t) < .15 ? 'the position is even' : (t > 0 ? 'white' : 'black') + ' is better') + ' <b>(' + sg(t) + ')</b> and expects white to score <b>' + Math.round(p * 100) + '%</b>. ' + X.on + ' of ' + 2 * net().H + ' neurons are on.' + inDanger();
    var th = D && (D.thinking || []).filter(function (x) { return x.id === G.id; })[0], tm = th && th.moves.filter(function (x) { return x[0] === view - 1; })[0];
    if (tm && tm[4]) h += ' axiom looked at ' + big(tm[4]) + ' positions, ' + tm[3] + ' moves deep, in ' + (tm[2] / 1000).toFixed(1) + ' seconds to pick ' + esc(G.sans[view - 1]) + '.';
    html('verdict', h); grids(); sets(); detail(); opinion();
  }
  function inDanger() { // only nets from 6 on are told this
    var d = X.danger, n = function (s) { return 'abcdefgh'[s & 7] + ((s >> 3) + 1); }; if (!d) return '';
    return ' it sees ' + (d.hang.length ? 'unprotected pieces under attack on ' + d.hang.map(n).join(', ') : 'no unprotected pieces under attack') + (d.cheap.length ? ', and pieces attacked by cheaper ones on ' + d.cheap.map(n).join(', ') : '') + '.';
  }
  function board(last) {
    var el = $('board'), flip = !G.white, worth = X && $('worth').checked ? X.worth : null, h = '', rows = G.fens[view].split(' ')[0].split('/').map(function (r) { return r.replace(/\d/g, function (n) { return '        '.slice(0, +n); }); });
    for (var i = 0; i < 64; i++) {
      var k = flip ? 63 - i : i, r = k >> 3, c = k & 7, ch = rows[r][c], n = 'abcdefgh'[c] + (8 - r), up = ch.toUpperCase();
      h += '<div class="sq' + ((r + c) & 1 ? ' dark' : '') + (last && (last.slice(0, 2) === n || last.slice(2, 4) === n) ? ' last' : '') + '">' + (ch !== ' ' ? '<img class="piece" alt="" src="../pieces/' + (ch === up ? 'w' : 'b') + up + '.svg">' : '') + (worth && n in worth ? '<span class="worth">' + ((ch === up ? 1 : -1) * worth[n] / 100).toFixed(1) + '</span>' : '') + (i % 8 === 0 ? '<span class="coord rank">' + (8 - r) + '</span>' : '') + (i > 55 ? '<span class="coord file">' + 'abcdefgh'[c] + '</span>' : '') + '</div>';
    }
    html('board', h); el.setAttribute('aria-label', 'chess board, ' + (view ? 'after ' + G.sans[view - 1] : 'starting position'));
  }
  var shown = [null, null], raf = 0;
  function paint(cv, vals, cols, max, sel) {
    var rows = vals.length / cols, s = 20, x = cv.getContext('2d'); if (cv.width !== cols * s || cv.height !== rows * s) { cv.width = cols * s; cv.height = rows * s; cv.style.aspectRatio = cols + '/' + rows; }
    x.clearRect(0, 0, cv.width, cv.height);
    for (var i = 0; i < vals.length; i++) { var a = Math.min(1, Math.sqrt(Math.abs(vals[i]) / max)), c = vals[i] > 0 ? WHITE : BLACK; if (a > .03) { x.fillStyle = 'rgba(' + c + ',' + a.toFixed(3) + ')'; x.fillRect((i % cols) * s + 1, Math.floor(i / cols) * s + 1, s - 2, s - 2); } }
    if (sel != null) { x.strokeStyle = '#f3f1ec'; x.lineWidth = 3; x.strokeRect((sel % cols) * s + 1.5, Math.floor(sel / cols) * s + 1.5, s - 3, s - 3); }
  }
  function grids() { // fade from the last position to this one
    cancelAnimationFrame(raf); var to = X.neurons, max = 1, from = shown, t0 = performance.now(), ms = still.matches ? 0 : 220;
    to.forEach(function (n) { for (var i = 0; i < n.length; i++) max = Math.max(max, Math.abs(n[i])); });
    (function step(t) {
      var f = ms ? Math.max(0, Math.min(1, (t - t0) / ms)) : 1;
      shown = to.map(function (n, v) { var o = from[v], r = new Float32Array(n.length); for (var i = 0; i < n.length; i++) r[i] = o && o.length === n.length ? o[i] + (n[i] - o[i]) * f : n[i]; paint($('grid-' + v), r, 16, max, neuron && neuron[0] === v ? neuron[1] : null); return r; });
      if (f < 1) raf = requestAnimationFrame(step);
    })(t0);
    to.forEach(function (n, v) { $('cap-' + v).textContent = 'neurons looking from ' + (v ? 'black' : 'white') + '\'s side: ' + sg(sum(Array.from(n)) / 100); });
  }
  function sets() {
    var n = net(), m = Math.max.apply(0, X.sets.map(Math.abs).concat(100));
    html('sets', X.sets.map(function (s, i) { var a = Math.round(i * 32 / n.B) + 1, b = Math.round((i + 1) * 32 / n.B), w = 50 * Math.abs(s) / m; return '<li' + (i === X.set ? ' class="on" aria-current="true"' : '') + '><span>' + a + ' to ' + b + '</span><span class="bar"><i class="' + (s < 0 ? 'neg' : '') + '" style="width:' + w.toFixed(1) + '%;left:' + (s < 0 ? 50 - w : 50).toFixed(1) + '%"></i></span><span>' + sg(s / 100) + '</span></li>'; }).join(''));
    $('sets').previousElementSibling.previousElementSibling.textContent = n.B > 1 ? 'its ' + n.B + ' output sets' : 'its one output set';
  }
  var NAMES = ['pawns', 'knights', 'bishops', 'rooks', 'queen', 'king'];
  function detail() {
    var el = $('neuron'); if (!neuron || neuron[1] >= net().H) { el.hidden = true; return; }
    var v = neuron[0], i = neuron[1], c = X.neurons[v][i] / 100, w = net().wants(i), max = 1; el.hidden = false;
    w.forEach(function (b) { b.forEach(function (x) { max = Math.max(max, Math.abs(x)); }); });
    el.innerHTML = '<p><b>neuron ' + (i + 1) + ', ' + (v ? 'black' : 'white') + '\'s side</b>: ' + (c ? 'pushes the score ' + sg(c) + ' here, towards ' + (c > 0 ? 'white' : 'black') + '.' : 'is off here.') + ' below is what it learned to look for: blue squares switch it on when that piece stands there, orange squares switch it off. its own side is at the bottom.</p><div class="wants">' + w.map(function (_, p) { return '<figure><canvas></canvas><figcaption>' + (p < 6 ? 'own ' : 'other ') + NAMES[p % 6] + '</figcaption></figure>'; }).join('') + '</div>';
    el.querySelectorAll('canvas').forEach(function (cv, p) { var b = []; for (var s = 0; s < 64; s++) b.push(w[p][s ^ 56]); paint(cv, b, 8, max); });
  }
  function opinion() {
    var l = Object.keys(nets).filter(function (n) { return nets[n]; }), s = [], key = [], cut = function (a) { return a.map(function (v) { return Math.max(-8, Math.min(8, v)); }); }, k = 0;
    l.forEach(function (n) { if (n !== cur) { var c = LINES[k++ % LINES.length]; s.push({ v: cut(evals(n)), color: c, width: 1.5 }); key.push(['net ' + n, c]); } });
    var g = D && D.games.filter(function (x) { return x.id === G.id; })[0];
    if (g && g.cp) { s.push({ v: cut([0].concat(g.cp.map(function (x) { return x / 100; }))), color: '#f3f1ec', dash: true }); key.unshift(['stockfish 18, after searching', '#f3f1ec']); }
    s.push({ v: cut(evals(cur)), color: '#8fd3ff', width: 3 }); key.unshift(['net ' + cur, '#8fd3ff']);
    chart('opinion', s, { label: 'score after each move from every net', lo: -8, hi: 8, h: 230, mark: view, fmt: function (v) { return sg(v, 0) || '0'; }, x0: 'up is good for white. pick a point to jump there.', x1: 'move ' + Math.ceil(G.moves.length / 2), pick: go }); legend('opinion-key', key);
  }
  function go(k) { if (!G) return; view = Math.max(0, Math.min(G.moves.length, k)); draw(); }

  // ---------- estimated elo ----------
  function elo(loss) { // the same sums as tools/calibrate.py
    var c = D.calibration.curve, v = Math.log(loss + .002), k = 0, n = c.length; if (v <= c[n - 1][0]) k = n - 2; else if (v < c[0][0]) while (!(c[k][0] >= v && v >= c[k + 1][0])) k++;
    return Math.max(400, Math.min(3400, c[k][1] + (c[k + 1][1] - c[k][1]) * (v - c[k][0]) / (c[k + 1][0] - c[k][0])));
  }
  function pool(l, o) { var a = 0, n = 0; l.forEach(function (g) { var x = g[o ? 'oppLoss' : 'loss'], c = g[o ? 'oppCounted' : 'counted']; if (x != null) { a += x * c; n += c; } }); return n >= 12 && D.calibration ? { elo: Math.round(elo(a / n)), loss: a / n, n: n } : null; }
  function drawElo() {
    var c = D.calibration, l = D.games.filter(function (g) { return g.elo; });
    if (!c || !l.length) { $('elo-sub').textContent = 'the second engine hasn\'t looked at any games yet.'; return; }
    var me = pool(D.games), op = pool(D.games, true), hum = D.games[D.games.length - 1], best = l.reduce(function (a, g) { return g.elo > a.elo ? g : a; }), last = l.slice(-10), rated = D.games.filter(blitz), lr = rated[rated.length - 1];
    $('elo-sub').textContent = D.judge.name + ' looked at every position of ' + l.length + ' of ' + D.games.length + ' games and measured how much each move gave away. that is turned into the lichess bot rating of players who give away the same amount.';
    nums('elo-nums', [['axiom, all games', me.elo + ' ± ' + c.err_many_strong], ['axiom, last 10', (pool(last) || {}).elo || ''], ['its opponents', op ? op.elo : ''], ['real lichess blitz rating', lr ? lr.rating + lr.diff : 'none'], ['best single game', best.elo]]);
    var ix = D.games.map(function (_, i) { return i + 1; }), roll = D.games.map(function (g, i) { var z = D.games.slice(Math.max(0, i - 9), i + 1), p = z.filter(function (g) { return g.elo; }).length > 4 && pool(z); return p ? p.elo : null; }), name = function (i) { return 'game ' + (i + 1) + ' against ' + D.games[i].opp; };
    chart('elo-chart', [{ v: D.games.map(function (g) { return g.oppElo == null ? null : g.oppElo; }), x: ix, color: '#f59e4c', dots: 1, r: 2.5, faint: 1, what: 'opponent' }, { v: D.games.map(function (g) { return g.elo == null ? null : g.elo; }), x: ix, color: '#8fd3ff', dots: 1, what: 'axiom' }, { v: D.games.map(function (g) { return blitz(g) ? g.rating + g.diff : null; }), x: ix, color: '#a6a3ab', dash: 1, join: 1 }, { v: roll, x: ix, color: '#8fd3ff', width: 3 }],
      { label: 'estimated elo by game', fmt: Math.round, pad: 100, x0: 'game 1', x1: 'game ' + D.games.length, tip: function (s, i, v) { return name(i) + ', ' + s.what + ' played like ' + v; } });
    legend('elo-key', [['axiom, average of 10 games', '#8fd3ff'], ['axiom, one game', '#8fd3ff', 1], ['opponent, one game', '#f59e4c', 1], ['real lichess blitz rating', '#a6a3ab']]);
    html('elo-how', '<p>' + esc(D.judge.name) + ' is a separate engine and only judges. it never plays for axiom or teaches it. it spends ' + D.judge.nodes.toLocaleString() + ' positions on every move, skips the first 5 moves of each side, and skips positions that are already won or lost.</p><p>to turn mistakes into a rating, it judged ' + c.samples + ' performances by ' + c.players + ' other lichess bots whose blitz ratings are known. the line below is what it found.</p><p><b>how far off it is.</b> tested on bots it had not seen: for one game, two out of three estimates land within ' + c.err_game + ' points (' + c.err_game_strong + ' for bots above 2300). over many games by one bot, within ' + c.err_many + ' (' + c.err_many_strong + ' above 2300). so a single game\'s number is a rough guess, and the average is the one to trust.</p><p>an easy opponent or a short game can make either side look stronger than it is.</p>');
    chart('curve', [{ v: c.curve.map(function (p) { return p[1]; }), x: c.curve.map(function (p) { return (Math.exp(p[0]) - .002) * 100; }), color: '#8fd3ff', width: 3 }, { v: [me.elo], x: [me.loss * 100], color: '#f3f1ec', dots: 1, r: 6 }], { label: 'rating by how much is given away per move', fmt: Math.round, x0: 'fewer mistakes', x1: (Math.exp(c.curve[0][0]) * 100).toFixed(1) + '% of a win given away per move', tip: function () { return 'axiom: ' + (me.loss * 100).toFixed(2) + '% per move, ' + me.elo; } });
  }

  // ---------- exact numbers ----------
  var F = { kind: 'all', color: 'all', net: 'all' };
  function chosen() { return D.games.filter(function (g) { return (F.kind === 'all' || (F.kind === 'rated') === g.rated) && (F.color === 'all' || (F.color === 'white') === g.white) && (F.net === 'all' || g.net === F.net); }); }
  function blitz(g) { return g.speed === 'blitz' && g.rated && g.diff != null; } // each time control has its own rating
  function wdl(l) { var w = 0, d = 0; l.forEach(function (g) { if (g.result === 1) w++; else if (g.result === .5) d++; }); return [w, d, l.length - w - d]; }
  function perf(l) { // the rating that would score exactly this against these opponents
    l = l.filter(function (g) { return g.rated && g.oppRating; }); var s = sum(l.map(function (g) { return g.result; })), lo = 0, hi = 4500; if (!l.length || !s || s === l.length) return null;
    for (var i = 0; i < 40; i++) { var m = (lo + hi) / 2, e = sum(l.map(function (g) { return 1 / (1 + Math.pow(10, (g.oppRating - m) / 400)); })); if (e < s) lo = m; else hi = m; } return Math.round(lo);
  }
  function run(l, ok) { var b = 0, n = 0; l.forEach(function (g) { n = ok(g) ? n + 1 : 0; b = Math.max(b, n); }); return b; }
  function chips(k, l) { return l.map(function (x) { return '<button type="button" class="chip" data-k="' + k + '" data-v="' + esc(x[0]) + '" aria-pressed="' + (F[k] === x[0]) + '">' + esc(x[1]) + '</button>'; }).join(''); }
  function by(l, f) { var m = {}; l.forEach(function (g) { var k = f(g); if (k != null) (m[k] = m[k] || []).push(g); }); return m; }
  function split(title, m, order, max) {
    var ks = (order ? order.filter(function (k) { return m[k]; }) : Object.keys(m).sort(function (a, b) { return m[b].length - m[a].length; })), more = max && ks.length > max ? ks.length - max : 0; if (more) ks = ks.slice(0, max); if (!ks.length) return '';
    return '<div><h3>' + title + '</h3><ul class="split">' + ks.map(function (k) { var r = wdl(m[k]), n = m[k].length, e = m[k].filter(function (g) { return g.elo; }).length > 2 && pool(m[k]); return '<li><span>' + esc(k) + '</span><span class="wdl" role="img" aria-label="' + r[0] + ' won, ' + r[1] + ' drawn, ' + r[2] + ' lost">' + ['w', 'd', 'l'].map(function (c, i) { return r[i] ? '<i class="' + c + '" style="flex:' + r[i] + '"></i>' : ''; }).join('') + '</span><span>' + r.join('-') + ', ' + Math.round(100 * (r[0] + r[1] / 2) / n) + '%' + (e ? ', ~' + e.elo : '') + '</span></li>'; }).join('') + '</ul>' + (more ? '<p class="sub">and ' + more + ' more in the table below.</p>' : '') + '</div>';
  }
  function drawNumbers() {
    var all = D.games, l = chosen(), used = {}; all.forEach(function (g) { used[g.net] = 1; });
    html('filters', chips('kind', [['all', 'all games'], ['rated', 'rated'], ['casual', 'unrated']]) + chips('color', [['all', 'both colours'], ['white', 'as white'], ['black', 'as black']]) + chips('net', [['all', 'every version']].concat(Object.keys(used).map(function (n) { return [n, n]; }))));
    if (!l.length) { $('numbers-sub').textContent = 'no games match.'; html('facts', ''); html('splits', ''); return drawGames(l); }
    var r = wdl(l), rated = l.filter(blitz), won = rated.filter(function (g) { return g.result === 1 && g.oppRating; }).sort(function (a, b) { return b.oppRating - a.oppRating; })[0], lost = rated.filter(function (g) { return !g.result && g.oppRating; }).sort(function (a, b) { return a.oppRating - b.oppRating; })[0];
    var after = rated.map(function (g) { return g.rating + g.diff; }), sc = l.filter(function (g) { return g.counted; }), mv = sum(sc.map(function (g) { return g.counted; })), f = function (k) { return l.map(function (g) { return g[k]; }).filter(function (v) { return v != null; }); }, th = l.filter(function (g) { return g.think; }), tn = sum(th.map(function (g) { return g.think.moves; })), slip = [0, 1, 2].map(function (i) { return sum(sc.map(function (g) { return g.slips[i]; })); }), ch = D.challenges || {}, cur1 = l[l.length - 1].result, streak = 0;
    for (var i = l.length - 1; i >= 0 && l[i].result === cur1; i--) streak++;
    var shortW = l.filter(function (g) { return g.result === 1; }).sort(function (a, b) { return a.plies - b.plies; })[0], long = l.slice().sort(function (a, b) { return b.plies - a.plies; })[0], link = function (g, t) { return g ? '<a class="sub" href="https://lichess.org/' + esc(g.id) + '">' + esc(t) + '</a>' : 'none yet'; }, per = function (n) { return mv && !n ? 'none' : mv ? n + ' (1 in ' + Math.round(mv / n) + ')' : 'not known yet'; };
    $('numbers-sub').textContent = l.length + (l.length === 1 ? ' game' : ' games') + (l.length < all.length ? ' of ' + all.length : '') + ', from ' + when(l[0].at) + ' to ' + when(l[l.length - 1].end) + '. updated ' + ago(D.updated) + '.';
    html('facts', [['results', [['won, drawn, lost', r.join(', ')], ['points scored', (r[0] + r[1] / 2) + ' of ' + l.length + ' (' + (100 * (r[0] + r[1] / 2) / l.length).toFixed(1) + '%)'], ['current streak', streak + (cur1 === 1 ? ' won' : cur1 ? ' drawn' : ' lost')], ['longest winning streak', run(l, function (g) { return g.result === 1; })], ['longest without losing', run(l, function (g) { return g.result > 0; })]]],
      ['blitz rating', [['now', dash(after[after.length - 1])], ['highest', after.length ? Math.max.apply(0, after) : 'not known yet'], ['lowest', after.length ? Math.min.apply(0, after) : 'not known yet'], ['performance rating', dash(perf(rated))], ['average opponent', dash(avg(rated.map(function (g) { return g.oppRating; })), Math.round)], ['best win', [link(won, won && won.opp + ' ' + won.oppRating)]], ['worst loss', [link(lost, lost && lost.opp + ' ' + lost.oppRating)]]]],
      ['moves, judged by the second engine', [['same move as stockfish', mv ? (100 * sum(sc.map(function (g) { return g.top; })) / mv).toFixed(1) + '%' : 'not known yet'], ['win chance given away per move', sc.length ? (100 * pool(sc).loss).toFixed(2) + '%' : 'not known yet'], ['small slips, 5 to 10%', per(slip[0])], ['mistakes, 10 to 20%', per(slip[1])], ['blunders, over 20%', per(slip[2])], ['accuracy, by gk engine', dash(avg(f('accuracy')), function (v) { return v.toFixed(1) + '%'; })]]],
      ['length and clock', [['average game', Math.round(avg(f('plies')) / 2) + ' moves'], ['shortest win', [link(shortW, shortW && Math.ceil(shortW.plies / 2) + ' moves')]], ['longest game', [link(long, Math.ceil(long.plies / 2) + ' moves')]], ['time per move', dash(avg(f('avgTime')), function (v) { return v.toFixed(1) + ' s'; })], ['longest think', f('maxTime').length ? Math.max.apply(0, f('maxTime')) + ' s' : 'not known yet'], ['clock left at the end', dash(avg(f('leftTime')), function (v) { return Math.round(v) + ' s on average'; })]]],
      ['thinking', th.length ? [['games recorded', th.length], ['positions searched', big(sum(th.map(function (g) { return g.think.nodes; })))], ['per second', big(avg(th.map(function (g) { return g.think.nps; })))], ['per move', big(sum(th.map(function (g) { return g.think.nodes; })) / tn)], ['average depth', (sum(th.map(function (g) { return g.think.depth * g.think.moves; })) / tn).toFixed(1) + ' moves ahead']] : [['games recorded', 'starts with the next game']]],
      ['finding opponents, all time', [['challenges sent', ch.asked || 0], ['turned down', ch['said no'] || 0], ['stopped by lichess\'s daily limit', ch['refused by lichess'] || 0], ['challenged by others', (ch['incoming accepted'] || 0) + (ch['incoming declined'] || 0)], ['of those accepted', ch['incoming accepted'] || 0]]]
    ].map(function (b) { return '<dl><h3>' + b[0] + '</h3>' + b[1].map(function (x) { return '<div><dt>' + esc(x[0]) + '</dt><dd>' + (Array.isArray(x[1]) ? x[1][0] : esc(x[1])) + '</dd></div>'; }).join('') + '</dl>'; }).join(''));
    var B = ['200+ stronger', '50 to 200 stronger', 'about equal', '50 to 200 weaker', '200+ weaker'], N = ['up to 30 moves', '31 to 50', '51 to 80', 'over 80'];
    html('splits', split('by colour', by(l, function (g) { return g.white ? 'white' : 'black'; })) + split('by version', by(l, function (g) { return g.net; }), Object.keys(used)) + split('by opponent strength', by(l, function (g) { if (!g.oppRating || !g.rating) return null; var d = g.oppRating - g.rating; return B[d >= 200 ? 0 : d >= 50 ? 1 : d > -50 ? 2 : d > -200 ? 3 : 4]; }), B) + split('by length', by(l, function (g) { var m = Math.ceil(g.plies / 2); return N[m <= 30 ? 0 : m <= 50 ? 1 : m <= 80 ? 2 : 3]; }), N)
      + split('by ending', by(l, function (g) { return ENDS[g.how] || g.how; })) + phases(l) + split('by opening', by(l, function (g) { return g.opening ? g.opening.split(':')[0] : null; }), null, 10) + split('by opponent', by(l, function (g) { return g.opp; }), null, 10) + '<p class="sub">won-drawn-lost, share of points, and the second engine\'s estimate where it has judged at least 3 games.</p>');
    drawGames(l);
  }
  function phases(l) {
    var P = ['opening, 27 to 32 pieces', 'middlegame, 20 to 26', 'late middlegame, 12 to 19', 'endgame, 2 to 11'], a = P.map(function (_, i) { var s = 0, n = 0; l.forEach(function (g) { if (g.phase) { s += g.phase[i][0]; n += g.phase[i][1]; } }); return n ? [s / n * 100, n] : null; }), m = Math.max.apply(0, a.map(function (x) { return x ? x[0] : 0; })); if (!m) return '';
    return '<div><h3>where it gives points away</h3><ul class="split">' + a.map(function (x, i) { return x ? '<li><span>' + P[i] + '</span><span class="wdl" aria-hidden="true"><i class="l" style="width:' + (100 * x[0] / m).toFixed(1) + '%"></i></span><span>' + x[0].toFixed(2) + '% a move</span></li>' : ''; }).join('') + '</ul></div>';
  }

  // ---------- every game ----------
  var COLS = [['game', 'at'], ['when', 'at'], ['opponent', 'opp'], ['their rating', 'oppRating'], ['result', 'result'], ['how', 'how'], ['opening', 'opening'], ['moves', 'plies'], ['version', 'net'], ['axiom played like', 'elo'], ['opponent played like', 'oppElo'], ['blunders', 'slips'], ['rating after', 'rating'], ['the game', null]], sort = ['at', -1];
  function val(g, k) { var v = g[k]; return k === 'slips' ? v && v[2] : k === 'rating' ? g.rated && g.diff != null ? g.rating + g.diff : null : typeof v === 'string' ? v.toLowerCase() : v; }
  function spark(g) {
    if (!g.cp) return ''; var n = g.cp.length, p = g.cp.map(function (v, i) { return (110 * i / Math.max(1, n - 1)).toFixed(1) + ',' + (14 - 13 * (2 / (1 + Math.exp(-v * (g.white ? 1 : -1) / 250)) - 1)).toFixed(1); });
    return '<svg class="spark" viewBox="0 0 110 28" role="img" aria-label="score through the game, up is good for axiom"><line x1="0" x2="110" y1="14" y2="14" stroke="var(--line)"/><polyline points="' + p.join(' ') + '" fill="none" stroke="var(--accent)" stroke-width="1.5"/></svg>';
  }
  function drawGames(l) {
    var k = sort[0], s = sort[1], no = {}; D.games.forEach(function (g, i) { no[g.id] = i + 1; });
    l = l.slice().sort(function (a, b) { var x = val(a, k), y = val(b, k); if (x == null || y == null) return x == null ? y == null ? 0 : 1 : -1; return (x < y ? -1 : x > y ? 1 : 0) * s || b.at - a.at; });
    html('g-head', '<tr>' + COLS.map(function (c, i) { return c[1] ? '<th' + (k === c[1] && i !== 0 ? ' aria-sort="' + (s > 0 ? 'ascending' : 'descending') + '"' : '') + '><button type="button" data-sort="' + c[1] + '">' + c[0] + '</button></th>' : '<th>' + c[0] + '</th>'; }).join('') + '</tr>');
    html('g-rows', l.map(function (g) {
      var r = g.result === 1 ? 'win' : g.result ? 'draw' : 'loss', a = val(g, 'rating');
      return '<tr><td><button type="button" class="pickgame" data-id="' + esc(g.id) + '" aria-label="run the net on game ' + no[g.id] + '">' + no[g.id] + '</button></td><td>' + when(g.at) + '</td><td><a href="https://lichess.org/' + esc(g.id) + '">' + esc(g.opp) + '</a></td><td class="n">' + (g.oppRating || '') + '</td><td><span class="' + r + '">' + r + '</span>, ' + (g.white ? 'white' : 'black') + (g.rated ? '' : ', unrated') + '</td><td>' + esc(ENDS[g.how] || g.how) + '</td><td>' + esc(g.opening) + '</td><td class="n">' + Math.ceil(g.plies / 2) + '</td><td>' + esc(g.net) + '</td><td class="n">' + (g.elo || (g.cp ? 'too short' : 'soon')) + '</td><td class="n">' + (g.oppElo || '') + '</td><td class="n">' + (g.slips ? g.slips[2] : '') + '</td><td class="n">' + (a == null ? '' : a + ' (' + sg(g.diff, 0) + ')' + (g.speed === 'blitz' ? '' : ', ' + esc(g.speed))) + '</td><td>' + spark(g) + '</td></tr>';
    }).join('') || '<tr><td colspan="14">no games match.</td></tr>');
  }
  $('csv').onclick = function () {
    var K = ['id', 'at', 'opp', 'oppRating', 'white', 'rated', 'result', 'how', 'eco', 'opening', 'plies', 'net', 'elo', 'oppElo', 'loss', 'oppLoss', 'counted', 'top', 'rating', 'diff', 'accuracy', 'avgTime', 'maxTime', 'leftTime'], b = this;
    var t = K.join(',') + '\n' + chosen().map(function (g) { return K.map(function (k) { var v = k === 'at' ? new Date(g.at).toISOString() : g[k]; v = v == null ? '' : String(v); if (/^[=+@]/.test(v)) v = '\'' + v; return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(','); }).join('\n');
    navigator.clipboard.writeText(t).then(function () { b.textContent = 'copied'; }, function () { b.textContent = 'couldn\'t copy'; }).then(function () { setTimeout(function () { b.textContent = 'copy as a spreadsheet'; }, 2000); });
  };

  // ---------- training ----------
  function drawTraining() {
    if (T) {
      $('train-sub').textContent = (Date.now() - T.updated > 20 * 60000 ? 'training isn\'t reporting right now. last seen: ' : '') + T.phase + '. updated ' + ago(T.updated) + '.';
      var e = T.epochs || [], z = e.slice(1), m = T.match, l = [['positions learned from', big(T.positions || 0)], ['passes over them', e.length]]; if (e.length) l.push(['error on unseen positions', e[e.length - 1].val.toFixed(5)]); if (m) l.push([m.a + ' against ' + m.b + ', ' + m.games + ' games', (m.elo > 0 ? '+' : '') + m.elo + ' elo' + (m.lo != null ? ' (' + m.lo + ' to ' + m.hi + ')' : '')]); nums('train-nums', l);
      chart('loss', [{ v: z.map(function (x) { return x.train; }), color: '#a6a3ab', dash: 1 }, { v: z.map(function (x) { return x.val; }), color: '#8fd3ff' }], { label: 'prediction error by training pass', pad: .001, fmt: function (v) { return v.toFixed(4); }, x0: 'prediction error, lower is better. solid: positions it never trained on. dashed: training positions.', x1: 'pass ' + e.length, empty: 'the curve starts after the second pass.' });
    } else $('train-sub').textContent = 'training data isn\'t available right now.';
    if (D) html('net-rows', D.nets.slice().reverse().map(function (n) { return '<tr><td>net ' + esc(n.name) + '</td><td>' + (n.positions ? n.positions + ' million positions' : '') + '</td><td>' + esc(n.size) + '</td><td>' + (n.games ? n.games.toLocaleString() + ' games: ' + n.w + ' won, ' + n.d + ' drawn, ' + n.l + ' lost' : esc(n.match)) + '</td><td>' + (n.elo == null ? '' : (n.elo > 0 ? '+' : '') + n.elo + ' (between ' + n.lo + ' and ' + n.hi + ')') + '</td><td class="' + (n.kept ? 'win' : 'loss') + '">' + (n.kept ? 'yes' : 'no') + '</td></tr>'; }).join(''));
  }

  // ---------- log ----------
  var KINDS = [['all', 'everything'], ['game', 'games'], ['challenge', 'challenges'], ['limit', 'lichess limits'], ['training', 'training'], ['system', 'system']], kind = 'all';
  function drawLog() {
    var l = (D ? D.log : []).concat((T && T.log || []).map(function (x) { return [x[0], 'training', x[1]]; })).reverse().sort(function (a, b) { return b[0] - a[0]; }), n = by(l, function (x) { return x[1]; });
    html('log-kinds', KINDS.filter(function (k) { return k[0] === 'all' || n[k[0]]; }).map(function (k) { return '<button type="button" class="chip" data-log="' + k[0] + '" aria-pressed="' + (k[0] === kind) + '">' + k[1] + '</button>'; }).join(''));
    l = l.filter(function (x) { return kind === 'all' || x[1] === kind; }); $('log-sub').textContent = 'what the bot and the training are doing, newest first. the last ' + l.length + ' lines.';
    html('log-lines', l.map(function (x) { return '<li><time>' + when(x[0]) + '</time><span>' + esc(x[2]).replace(/https:\/\/lichess\.org\/\w{8}/g, '<a href="$&">$&</a>') + '</span></li>'; }).join(''));
  }

  // ---------- wiring ----------
  function load() {
    var t = '?t=' + Math.floor(Date.now() / 60000);
    get(BASE + 'stats.json' + t, 'json').then(function (d) { D = d; loadNets(); drawElo(); drawNumbers(); drawTraining(); drawLog(); draw(); }).catch(function (e) { if (!D) ['elo-sub', 'numbers-sub', 'log-sub'].forEach(function (i) { $(i).textContent = 'the statistics aren\'t available right now. trying again.'; }); else if (window.console) console.warn(e); });
    get(BASE + 'axiom.json' + t, 'json').then(function (d) { T = d.training || null; drawTraining(); drawLog(); }).catch(function () { if (!T) drawTraining(); });
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return; var d = b.dataset;
    if (d.net) { cur = d.net; loadNets(); draw(); } else if (d.k) { F[d.k] = d.v; drawNumbers(); } else if (d.log) { kind = d.log; drawLog(); } else if (d.id) pick(d.id); else if (d.sort) { sort = [d.sort, sort[0] === d.sort ? -sort[1] : /^(opp|how|opening|net)$/.test(d.sort) ? 1 : -1]; drawNumbers(); } else if (b.id === 'golive') { pinned = false; G = null; refresh(); } else return;
    var q = d.net ? '[data-net="' + d.net + '"]' : d.k ? '[data-k="' + d.k + '"][data-v="' + d.v + '"]' : d.log ? '[data-log="' + d.log + '"]' : d.sort ? '[data-sort="' + d.sort + '"]' : null, n = q && document.querySelector(q); if (n && document.activeElement !== n) n.focus({ preventScroll: true });
  });
  $('nav-first').onclick = function () { go(0); }; $('nav-prev').onclick = function () { go(view - 1); }; $('nav-next').onclick = function () { go(view + 1); }; $('nav-last').onclick = function () { go(1e4); }; $('worth').onchange = draw;
  [0, 1].forEach(function (v) {
    var c = $('grid-' + v); c.onclick = function (e) { if (!X) return; var r = c.getBoundingClientRect(), n = Math.min(15, Math.floor((e.clientX - r.left) / r.width * 16)) + 16 * Math.floor((e.clientY - r.top) / r.height * net().H / 16); neuron = neuron && neuron[0] === v && neuron[1] === n ? null : [v, Math.min(net().H - 1, n)]; draw(); };
    c.onkeydown = function (e) { var s = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -16, ArrowDown: 16 }[e.key]; if (!s || !X) return; e.preventDefault(); e.stopPropagation(); neuron = [v, Math.max(0, Math.min(net().H - 1, neuron && neuron[0] === v ? neuron[1] + s : 0))]; draw(); };
  });
  document.addEventListener('keydown', function (e) { if (e.altKey || e.ctrlKey || e.metaKey) return; if (e.key === 'ArrowLeft') go(view - 1); if (e.key === 'ArrowRight') go(view + 1); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { refresh(); load(); } });
  var rz; window.addEventListener('resize', function () { clearTimeout(rz); rz = setTimeout(function () { Object.keys(charts).forEach(function (k) { charts[k](); }); }, 150); });
  document.querySelector('.how').addEventListener('toggle', function () { if (charts.curve) charts.curve(); });
  function every(ms, f) { f(); setInterval(function () { if (!document.hidden) f(); }, ms); }
  every(20000, refresh); every(90000, load);
})();
