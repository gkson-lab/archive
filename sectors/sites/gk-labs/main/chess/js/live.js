/* axiom live page. lichess is the source for games and rating; axiom.json holds all-time grades and training. */
(function () {
  'use strict';
  var USER = 'axiom-engine', API = 'https://lichess.org/api/';
  var DATA = 'https://raw.githubusercontent.com/gkson-lab/gkson-lab/axiom-data/axiom.json';
  var C = window.GKChessCore(false);
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function text(s, z) { return '<text class="g-text" x="12" y="12.6" text-anchor="middle" dominant-baseline="middle" font-size="' + z + '">' + s + '</text>'; }
  var GLYPH = {
    brilliant: text('!!', 11), great: text('!', 15), tricky: text('!?', 11), inaccuracy: text('?!', 11), mistake: text('?', 15), blunder: text('??', 11),
    best: '<path class="g-fill" d="M12 4.4l2.25 4.7 5.1.62-3.75 3.5 1 5.08L12 15.8l-4.6 2.5 1-5.08-3.75-3.5 5.1-.62z"/>',
    excellent: '<path class="g-fill" d="M6.6 11h2.6v7.8H6.6zM10.4 18.8V11.2l3-4.9c1-.2 1.9.6 1.7 1.6l-.6 2.9h3.1c1.1 0 1.8 1 1.6 2l-1.1 4.6c-.2 .9-1 1.4-1.9 1.4z"/>',
    good: '<path class="g-stroke" d="M7 12.4l3.3 3.3 6.9-7.1"/>',
    book: '<path class="g-fill" d="M5.2 6.9c2.4-.9 4.6-.7 6.2.7v10.9c-1.6-1.2-3.8-1.4-6.2-.7zM18.8 6.9c-2.4-.9-4.6-.7-6.2.7v10.9c1.6-1.2 3.8-1.4 6.2-.7z"/>',
    forced: '<path class="g-stroke" d="M6.5 12h10M12.8 7.6l4.4 4.4-4.4 4.4"/>', miss: '<path class="g-stroke" d="M8.2 8.2l7.6 7.6M15.8 8.2l-7.6 7.6"/>'
  };
  function badge(cat, cls) {
    return '<span class="badge ' + (cat ? 'b-' + cat : 'pending') + ' ' + (cls || '') + '" role="img" aria-label="' + (cat || 'grading') + '"><svg viewBox="0 0 24 24" aria-hidden="true">' + (cat ? GLYPH[cat] : text('...', 9)) + '</svg></span>';
  }
  function ago(t) {
    var s = Math.max(0, (Date.now() - t) / 1000);
    return s < 90 ? 'just now' : s < 5400 ? Math.round(s / 60) + ' min ago' : s < 129600 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' days ago';
  }
  function getJSON(u, h) { return fetch(u, { headers: h || {} }).then(function (r) { if (!r.ok) throw new Error(r.status); return r; }); }

  // ---------- grading worker ----------
  var worker = null, seq = 0, waiting = {};
  try {
    worker = new Worker(URL.createObjectURL(new Blob(['(' + window.GKChessCore.toString() + ')(true);'], { type: 'text/javascript' })));
    worker.onmessage = function (e) { var d = e.data; if (d.partial) return; var f = waiting[d.id]; delete waiting[d.id]; if (f) f(d.ok ? d.result : null); };
  } catch (e) { worker = null; }
  function analyze(moves, cb) {
    if (!worker) return cb(null);
    var id = ++seq; waiting[id] = cb;
    worker.postMessage({ id: id, cmd: 'analyze', startFen: null, moves: moves, timeMs: 350, lastMove: moves[moves.length - 1] || null });
  }

  // ---------- game ----------
  var G = null, view = 0, busy = false, stream = null;
  function newGame(meta) {
    G = { id: meta.id, meta: meta, moves: [], sans: [], fens: [C.START_FEN], grade: {}, ana: {}, wc: null, bc: null, at: 0, over: !live(meta), white: isUs(meta.players.white) };
    view = 0;
  }
  function live(m) { var s = m.status && m.status.name || m.status; return !s || s === 'started' || s === 'created'; } // the stream leaves the status out while a game is on
  function isUs(p) { return !!(p && p.user && p.user.id === USER); }
  function castle(pos, u) { // lichess may write castling as king takes rook
    if (pos.findUci(u)) return u;
    var m = { e1h1: 'e1g1', e1a1: 'e1c1', e8h8: 'e8g8', e8a8: 'e8c8' }[u];
    return m && pos.findUci(m) ? m : null;
  }
  function push(uci) {
    var p = C.buildPos(null, G.moves), u = castle(p, uci); if (!u) return false;
    var m = p.findUci(u), san = p.san(m, p.legalMoves()); p.make(m);
    var follow = view === G.moves.length; G.moves.push(u); G.sans.push(san); G.fens.push(p.fen()); if (follow) view = G.moves.length;
    return true;
  }
  function pushSan(s) {
    var p = C.buildPos(null, G.moves), l = p.legalMoves();
    for (var i = 0; i < l.length; i++) if (p.san(l[i], l).replace(/[+#]/g, '') === s.replace(/[+#]/g, '')) return push(C.moveUci(l[i]));
    return false;
  }
  // grade the newest ungraded move first, so the live position is never waiting on old ones
  function gradeNext() {
    if (busy || !G || document.hidden) return;
    var g = G, k = -1;
    for (var i = g.moves.length - 1; i >= 0; i--) if (!(i in g.grade)) { k = i; break; }
    if (k < 0) return;
    busy = true;
    analyze(g.moves.slice(0, k), function (a) {
      busy = false;
      if (a && a.moves.length) { g.ana[k] = a; g.grade[k] = C.classifyAll(a)[g.moves[k]] || null; } else g.grade[k] = null;
      if (g === G) { drawMoves(); drawBoard(); }
      gradeNext();
    });
  }

  function squares() {
    var h = '', b = $('board'); if (b.children.length) return;
    for (var i = 0; i < 64; i++) h += '<div class="sq' + ((i + (i >> 3)) & 1 ? ' dark' : '') + '"></div>';
    b.innerHTML = h;
  }
  function drawBoard() {
    if (!G) return;
    squares();
    var flip = !G.white, rows = G.fens[view].split(' ')[0].split('/'), last = view ? G.moves[view - 1] : '', cells = $('board').children;
    for (var r = 0; r < 8; r++) for (var c = 0, i = 0; i < rows[r].length; i++) {
      var ch = rows[r][i], n = ch >= '1' && ch <= '8' ? +ch : 1;
      for (var k = 0; k < n; k++, c++) {
        var name = 'abcdefgh'[c] + (8 - r), el = cells[flip ? 63 - (r * 8 + c) : r * 8 + c], up = ch.toUpperCase(), h = '';
        if (n === 1 && !(ch >= '1' && ch <= '8')) h = '<img class="piece" alt="" src="pieces/' + (ch === up ? 'w' : 'b') + up + '.svg">';
        if (last && last.slice(2, 4) === name && G.grade[view - 1] !== null) h += badge((G.grade[view - 1] || {}).cat, 'badge-corner');
        if (c === (flip ? 7 : 0)) h += '<span class="coord rank">' + (8 - r) + '</span>';
        if (r === (flip ? 0 : 7)) h += '<span class="coord file">' + 'abcdefgh'[c] + '</span>';
        el.classList.toggle('last', !!last && (last.slice(0, 2) === name || last.slice(2, 4) === name));
        if (el.dataset.h !== h) { el.innerHTML = h; el.dataset.h = h; }
      }
    }
    $('board').setAttribute('aria-label', 'chess board, ' + (view ? 'after ' + G.sans[view - 1] : 'starting position'));
    // the bar shows the grader's own score, from white's side
    var g = G.grade[view - 1], w = g ? (view % 2 ? g.wp : 1 - g.wp) : .5, bar = $('evalbar'), a = G.ana[view - 1], cp = '';
    if (a) a.moves.forEach(function (m) { if (m.uci === last) { var s = view % 2 ? 1 : -1; cp = m.mate ? 'M' + Math.abs(m.mate) : (Math.abs(m.cp) / 100).toFixed(1); w = m.mate ? (m.mate * s > 0 ? 1 : 0) : w; } });
    bar.classList.toggle('flipped', flip); $('evalbar-fill').style.height = (w * 100) + '%';
    $('evalbar-num').textContent = cp; $('evalbar-num').className = 'evalbar-num' + ((w < .5) !== flip ? ' top' : ''); $('evalbar-num').style.color = w < .5 ? '#ece9e2' : '#1a1a1f';
    $('nav-first').disabled = $('nav-prev').disabled = !view; $('nav-last').disabled = $('nav-next').disabled = view === G.moves.length;
    var e = $('explain');
    if (!view) e.textContent = '';
    else if (g) {
      var best = a && a.moves.slice().sort(function (x, y) { return y.score - x.score; })[0];
      e.innerHTML = '<strong>' + esc(G.sans[view - 1]) + '</strong> is ' + (/^[aeiou]/.test(g.cat) ? 'an ' : 'a ') + g.cat + (/^(inaccuracy|mistake|miss|blunder)$/.test(g.cat) ? '' : ' move') + (g.loss > .02 && best && best.uci !== last ? '. ' + esc(best.san) + ' was better, by ' + Math.round(g.loss * 100) + '% win chance.' : '.');
      if (g.cat === 'forced') e.innerHTML = '<strong>' + esc(G.sans[view - 1]) + '</strong> was the only legal move.'; else if (g.cat === 'best') e.innerHTML = '<strong>' + esc(G.sans[view - 1]) + '</strong> is the best move.'; else if (g.cat === 'book') e.innerHTML = '<strong>' + esc(G.sans[view - 1]) + '</strong> is a known opening move.';
    } else e.textContent = g === null ? '' : 'grading ' + G.sans[view - 1];
  }
  function drawMoves() {
    var h = '';
    for (var i = 0; i < G.moves.length; i += 2) {
      h += '<li><span class="mv-n">' + (i / 2 + 1) + '</span>';
      for (var k = i; k < i + 2; k++) h += k < G.moves.length ? '<button type="button" class="mv" data-k="' + (k + 1) + '" aria-current="' + (view === k + 1) + '">' + (G.grade[k] === null ? '' : badge((G.grade[k] || {}).cat)) + esc(G.sans[k]) + '</button>' : '<span></span>';
      h += '</li>';
    }
    var l = $('movelist'); if (l._h === h) return;
    var y = l.scrollTop; l.innerHTML = l._h = h;
    var cur = l.querySelector('[aria-current="true"]');
    if (cur && view === G.moves.length) l.scrollTop = l.scrollHeight; else l.scrollTop = y;
  }
  function player(p) { return p.user ? p.user.name : p.aiLevel ? 'stockfish level ' + p.aiLevel : 'anonymous'; }
  function drawMeta() {
    var m = G.meta, w = m.players.white, b = m.players.black, top = G.white ? b : w, bot = G.white ? w : b;
    var f = function (p) { return esc(player(p)) + '<span class="elo-small">' + (p.rating || '') + (p.provisional ? '?' : '') + '</span>'; };
    $('name-top').innerHTML = f(top); $('name-bottom').innerHTML = f(bot);
    $('game-title').textContent = G.over ? 'last game' : 'live game';
    var res = m.status && m.status.name || m.status, won = m.winner ? (m.winner === 'white') === G.white : null;
    var o = m.opening ? esc(m.opening.name) + '. ' : '';
    $('game-sub').innerHTML = o + (G.over ? (won === null ? 'drawn' : won ? 'axiom won' : 'axiom lost') + ' (' + esc(ENDS[res] || res) + '). ' : '') + '<a href="https://lichess.org/' + esc(G.id) + '">see it on lichess</a>';
    $('status').textContent = G.over ? 'not playing right now. the board shows its last game.' : 'playing ' + player(top) + ' right now';
  }
  var ENDS = { mate: 'checkmate', resign: 'resignation', outoftime: 'out of time', timeout: 'opponent left', stalemate: 'stalemate', draw: 'draw', aborted: 'aborted', noStart: 'never started', cheat: 'stopped by lichess', variantEnd: 'variant end' };
  function drawClocks() {
    if (!G) return;
    var turn = G.moves.length % 2 === 0, dt = G.over || !G.at || G.moves.length < 2 ? 0 : (Date.now() - G.at) / 1000;
    [[G.white, 'clock-bottom'], [!G.white, 'clock-top']].forEach(function (x) {
      var t = x[0] ? G.wc : G.bc, el = $(x[1]); if (t == null) { el.textContent = ''; return; }
      if (turn === x[0]) t = Math.max(0, t - dt);
      el.textContent = Math.floor(t / 60) + ':' + ('0' + Math.floor(t % 60)).slice(-2); el.classList.toggle('on', !G.over && turn === x[0]);
    });
  }
  function redraw() { drawMeta(); drawMoves(); drawBoard(); drawClocks(); gradeNext(); }

  function follow(id) {
    if (stream) stream.abort();
    var ctl = stream = new AbortController();
    fetch(API + 'stream/game/' + id, { signal: ctl.signal }).then(function (r) {
      if (!r.ok) throw new Error(r.status);
      var rd = r.body.getReader(), dec = new TextDecoder(), buf = '', n = 0;
      return (function next() {
        return rd.read().then(function (x) {
          if (x.done) return;
          buf += dec.decode(x.value, { stream: true }); var ls = buf.split('\n'); buf = ls.pop();
          ls.forEach(function (l) {
            if (!l.trim() || !G || G.id !== id) return; var d = JSON.parse(l);
            if (d.players) { G.meta.status = d.status; if (d.winner) G.meta.winner = d.winner; if (!live(d)) G.over = true; return; }
            if (d.lm) { n++; if (n > G.moves.length) push(d.lm); }
            if (d.wc != null) { G.wc = d.wc; G.bc = d.bc; G.at = Date.now(); }
          });
          if (G && G.id === id) redraw();
          return next();
        });
      })();
    }).catch(function () {}).then(function () { if (stream === ctl) { stream = null; setTimeout(refreshGame, 2500); } });
  }
  var asking = false;
  function refreshGame() {
    if (asking || (stream && G && !G.over)) return;
    asking = true;
    getJSON(API + 'user/' + USER + '/current-game?clocks=true&opening=true', { Accept: 'application/json' }).then(function (r) { return r.json(); }).then(function (m) {
      if (!G || G.id !== m.id || G.over !== !live(m)) {
        var same = G && G.id === m.id; if (!same) newGame(m); else { G.meta = m; G.over = !live(m); }
        (m.moves ? m.moves.split(' ') : []).slice(G.moves.length).every(pushSan);
        var c = m.clocks || [], n = c.length; if (n > 1) { G.wc = c[n % 2 ? n - 1 : n - 2] / 100; G.bc = c[n % 2 ? n - 2 : n - 1] / 100; G.at = 0; }
        if (G.over && same) loadGames();
      }
      redraw(); if (!G.over && !stream) follow(m.id);
    }).catch(function () { $('status').textContent = G ? 'lichess isn\'t answering. trying again.' : 'couldn\'t reach lichess, or no games yet. trying again.'; }).then(function () { asking = false; });
  }

  // ---------- charts ----------
  function chart(el, series, o) {
    el._draw = function () { chart(el, series, o); };
    var W = Math.max(280, el.clientWidth || 1000), H = W < 600 ? 200 : 260, L = 56, R = 12, T = 12, B = 12, all = [].concat.apply([], series.map(function (s) { return s.v; }));
    var lo = Math.min.apply(0, all), hi = Math.max.apply(0, all), pad = (hi - lo) * .1 || o.pad; lo -= pad; hi += pad;
    var n = Math.max.apply(0, series.map(function (s) { return s.v.length; })), X = function (i) { return n > 1 ? L + (W - L - R) * i / (n - 1) : (L + W) / 2; }, Y = function (v) { return T + (H - T - B) * (hi - v) / (hi - lo); };
    var h = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(o.label) + '">';
    for (var g = 0; g <= 4; g++) { var v = lo + (hi - lo) * g / 4; h += '<line class="grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(v) + '" y2="' + Y(v) + '"/><text x="' + (L - 8) + '" y="' + (Y(v) + 4) + '" text-anchor="end">' + o.fmt(v) + '</text>'; }
    series.forEach(function (s) {
      h += '<polyline class="' + s.c + '" points="' + s.v.map(function (v, i) { return X(i).toFixed(1) + ',' + Y(v).toFixed(1); }).join(' ') + '"/>';
      if (s.v.length < 60 && s.c === 'line') s.v.forEach(function (v, i) { h += '<circle class="pt" cx="' + X(i) + '" cy="' + Y(v) + '" r="3.5"><title>' + esc(o.tip(i, v)) + '</title></circle>'; });
    });
    h += '</svg><p class="axis"><span>' + esc(o.x0) + '</span><span>' + esc(o.x1) + '</span></p>';
    el.innerHTML = h;
  }
  function nums(el, list) { el.innerHTML = list.map(function (x) { return '<div><dt>' + esc(x[0]) + '</dt><dd>' + esc(x[1]) + '</dd></div>'; }).join(''); }

  // ---------- profile + results ----------
  var D = null, games = [];
  function loadProfile() {
    getJSON(API + 'user/' + USER).then(function (r) { return r.json(); }).then(function (u) {
      var l = [];
      ['bullet', 'blitz', 'rapid', 'classical'].forEach(function (k) { var p = u.perfs && u.perfs[k]; if (p && p.games) l.push([k, p.rating + (p.prov ? '?' : '')]); });
      if (!l.length) l.push(['rating', 'not rated yet']);
      l.push(['games', u.count.all], ['won', u.count.win], ['drawn', u.count.draw], ['lost', u.count.loss]);
      nums($('nums'), l);
    }).catch(function () { if (!$('nums').children.length) nums($('nums'), [['rating', 'lichess isn\'t answering']]); });
  }
  function loadGames() {
    getJSON(API + 'games/user/' + USER + '?max=100&moves=false&opening=true&ongoing=false&finished=true', { Accept: 'application/x-ndjson' }).then(function (r) { return r.text(); }).then(function (t) {
      games = t.trim() ? t.trim().split('\n').map(JSON.parse).filter(function (g) { return !live(g); }) : []; drawGames();
    }).catch(function () { if (!games.length) $('games').innerHTML = '<tr><td colspan="7">couldn\'t load games from lichess.</td></tr>'; });
  }
  function drawGames() {
    var byId = {}; if (D) (D.games || []).forEach(function (g) { byId[g.id] = g; });
    $('games').innerHTML = games.slice(0, 20).map(function (g) {
      var w = isUs(g.players.white), us = g.players[w ? 'white' : 'black'], op = g.players[w ? 'black' : 'white'], r = !g.winner ? 'draw' : (g.winner === 'white') === w ? 'win' : 'loss', d = us.ratingDiff;
      if (g.status === 'aborted' || g.status === 'noStart') r = 'aborted';
      return '<tr><td><a href="https://lichess.org/' + esc(g.id) + '"><span class="' + r + '">' + r + '</span></a></td><td>' + esc(player(op)) + ' ' + (op.rating || '') + '</td><td>' + esc(ENDS[g.status] || g.status) + '</td><td>' + esc(g.opening ? g.opening.name : '') + '</td><td>' + (us.rating ? us.rating + (d || 0) + (d ? ' (' + (d > 0 ? '+' : '') + d + ')' : '') : '') + '</td><td>' + (byId[g.id] ? byId[g.id].accuracy.toFixed(1) + '%' : 'not graded yet') + '</td><td>' + ago(g.lastMoveAt) + '</td></tr>';
    }).join('') || '<tr><td colspan="7">no finished games yet.</td></tr>';
    var bl = games.filter(function (g) { return g.rated && g.perf === 'blitz' && g.players[isUs(g.players.white) ? 'white' : 'black'].ratingDiff != null; }).reverse();
    if (bl.length) {
      var v = bl.map(function (g) { var u = g.players[isUs(g.players.white) ? 'white' : 'black']; return u.rating + u.ratingDiff; }), a = bl[0].players[isUs(bl[0].players.white) ? 'white' : 'black'].rating;
      chart($('rating-chart'), [{ v: [a].concat(v), c: 'line' }], { label: 'blitz rating after each game', pad: 50, fmt: Math.round, x0: 'blitz rating, ' + ago(bl[0].createdAt), x1: 'now', tip: function (i, x) { return (i ? 'game ' + i : 'start') + ': ' + x; } });
    } else $('rating-chart').innerHTML = '<p class="sub">the graph starts after its first finished rated game.</p>';
  }

  // ---------- all-time grades + training ----------
  function loadData() {
    getJSON(DATA + '?t=' + Math.floor(Date.now() / 60000)).then(function (r) { return r.json(); }).then(function (d) { D = d; drawData(); drawGames(); })
      .catch(function () { if (!D) { $('grades-sub').textContent = 'grades aren\'t available right now.'; $('train-sub').textContent = 'training data isn\'t available right now.'; } });
  }
  function drawData() {
    var tot = 0, max = 1, gr = D.grades || {}; C.CATEGORIES.forEach(function (c) { var n = gr[c.id] || 0; tot += n; max = Math.max(max, n); });
    $('grades-sub').textContent = tot ? tot.toLocaleString() + ' moves in ' + D.games.length + (D.games.length === 1 ? ' game' : ' games') + ', ' + D.accuracy.toFixed(1) + '% average accuracy. axiom\'s own moves only, graded by gk engine, which is weaker than axiom, so some verdicts will be wrong.' : 'the first finished game hasn\'t been graded yet.';
    $('gradebars').innerHTML = !tot ? '' : C.CATEGORIES.map(function (c) { var n = gr[c.id] || 0; return '<li>' + badge(c.id) + '<span>' + c.name + '</span><span class="gb-track">' + (n ? '<span class="gb-fill" style="width:' + (100 * n / max) + '%;background:var(--c-' + c.id + ')"></span>' : '') + '</span><span class="gb-n">' + n + '<span class="gb-pct"> (' + (100 * n / tot).toFixed(1) + '%)</span></span></li>'; }).join('');
    var t = D.training; if (!t) { $('train-sub').textContent = 'no training data yet.'; return; }
    var stale = Date.now() - t.updated > 20 * 60000;
    $('train-sub').textContent = (stale ? 'training isn\'t reporting right now. last seen: ' : '') + t.phase + '. updated ' + ago(t.updated) + '.';
    nums($('train-nums'), [['round', t.round], ['positions learned from', (t.positions || 0).toLocaleString()], ['nets kept', (t.rounds || []).filter(function (r) { return r.accepted; }).length]]);
    var e = t.epochs || [];
    if (e.length > 1) {
      // the first pass is far off and would flatten the rest of the graph
      var z = e.slice(1);
      chart($('loss-chart'), [{ v: z.map(function (x) { return x.train; }), c: 'line2' }, { v: z.map(function (x) { return x.val; }), c: 'line' }], { label: 'prediction error by training pass', pad: .001, fmt: function (v) { return v.toFixed(4); }, x0: 'prediction error, lower is better. solid: positions it never trained on. dashed: training positions.', x1: 'pass ' + e.length, tip: function (i, v) { return 'pass ' + (i + 2) + ': ' + v.toFixed(5); } });
    }
    $('rounds').innerHTML = (t.rounds || []).slice().reverse().map(function (r) { return '<li><b>round ' + esc(r.round) + '</b>, ' + (r.accepted ? 'kept' : 'not kept') + '. ' + esc(r.games) + ' test games against the version before it: ' + (r.elo > 0 ? '+' : '') + r.elo + ' elo (likely between ' + r.lo + ' and ' + r.hi + ').</li>'; }).join('');
  }

  // ---------- controls ----------
  function go(k) { if (!G) return; view = Math.max(0, Math.min(G.moves.length, k)); drawMoves(); drawBoard(); }
  $('nav-first').onclick = function () { go(0); }; $('nav-prev').onclick = function () { go(view - 1); }; $('nav-next').onclick = function () { go(view + 1); }; $('nav-last').onclick = function () { go(1e4); };
  $('movelist').onclick = function (e) { var b = e.target.closest('.mv'); if (b) { var k = +b.dataset.k; go(k); var n = $('movelist').querySelector('[data-k="' + k + '"]'); if (n) n.focus({ preventScroll: true }); } };
  document.addEventListener('keydown', function (e) { if (e.altKey || e.ctrlKey || e.metaKey) return; if (e.key === 'ArrowLeft') go(view - 1); if (e.key === 'ArrowRight') go(view + 1); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { refreshGame(); loadProfile(); loadData(); gradeNext(); } });
  function every(ms, f) { f(); setInterval(function () { if (!document.hidden) f(); }, ms); }
  var rz; window.addEventListener('resize', function () { clearTimeout(rz); rz = setTimeout(function () { ['rating-chart', 'loss-chart'].forEach(function (id) { if ($(id)._draw) $(id)._draw(); }); }, 150); });
  squares(); every(20000, refreshGame); every(60000, loadProfile); every(180000, loadGames); every(120000, loadData); setInterval(drawClocks, 250);
})();
