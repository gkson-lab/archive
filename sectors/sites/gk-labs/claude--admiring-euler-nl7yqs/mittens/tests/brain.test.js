// node --test mittens/tests/brain.test.js
'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const C = require('../../chess/js/core.js')(false), B = require('../brain.js');
const game = (moves, you = 'w') => { const g = B.newGame(you, 1); for (const m of moves.split(' ').filter(Boolean)) assert.ok(B.play(C, g, m), m); return g; };
const from = (fen, you = 'w') => ({ ...B.newGame(you, 1), fens: [fen] });
const line = (move, cp) => ({ move, cp });

test('reads engine lines, and skips bounds and noise', () => {
  assert.deepEqual(B.parseInfo('info depth 15 seldepth 22 multipv 2 score cp -26 nodes 8 nps 8 hashfull 2 time 1 pv b1c3 g8f6'), { depth: 15, rank: 2, cp: -26, move: 'b1c3' });
  assert.equal(B.parseInfo('info depth 15 seldepth 25 multipv 3 score cp 12 upperbound nodes 8 time 1 pv d2d4'), null);
  assert.equal(B.parseInfo('info depth 5 currmove e2e4 currmovenumber 1'), null);
  const mate = n => B.parseInfo('info depth 9 seldepth 9 multipv 1 score mate ' + n + ' nodes 1 pv a1a2').cp;
  assert.ok(mate(1) > mate(3) && mate(3) > 30000 && mate(-1) < mate(-3) && mate(-3) < -30000);
});
test('only uses a depth where every line finished', () => {
  const c = B.collector(), add = (d, r, cp, m) => c.add('info depth ' + d + ' seldepth 9 multipv ' + r + ' score cp ' + cp + ' nodes 1 pv ' + m);
  assert.deepEqual(c.lines(2), []);
  add(8, 1, 30, 'e2e4'); add(8, 2, 35, 'd2d4'); add(9, 1, 90, 'a2a3');
  assert.deepEqual(c.lines(2).map(l => l.move), ['d2d4', 'e2e4']);
});
test('checkmate, stalemate, repetition, bare kings and 50 moves end a game', () => {
  const mate = game('f2f3 e7e5 g2g4 d8h4'); assert.deepEqual(mate.end, { result: '0-1', why: 'checkmate' }); assert.equal(B.outcome(mate), 'loss');
  assert.equal(B.play(C, mate, 'a2a3'), false);
  assert.equal(game('g1f3 g8f6 f3g1 f6g8 g1f3 g8f6 f3g1').end, null);
  assert.equal(game('g1f3 g8f6 f3g1 f6g8 g1f3 g8f6 f3g1 f6g8').end.why, 'the same position three times');
  const one = (fen, m) => { const g = from(fen); assert.ok(B.play(C, g, m)); return g.end; };
  assert.equal(one('7k/8/6K1/8/8/8/8/5Q2 w - - 0 1', 'f1f7').why, 'stalemate');
  assert.equal(one('7k/8/8/8/8/8/6p1/6K1 w - - 0 1', 'g1g2').why, 'not enough pieces left to win');
  assert.equal(one('7k/8/8/8/8/8/R7/6K1 w - - 99 80', 'a2a3').why, '50 moves without a capture or pawn move');
  assert.equal(one('7k/R7/6K1/8/8/8/8/1R6 w - - 99 80', 'b1b8').why, 'checkmate');
});
test('illegal and vague moves change nothing', () => {
  const g = B.newGame('w', 1); for (const m of ['e2e5', 'e7e5', '', 'zz', '(none)']) assert.equal(B.play(C, g, m), false);
  assert.equal(g.moves.length, 0);
  assert.equal(B.play(C, from('8/P6k/8/8/8/8/8/K7 w - - 0 1'), 'a7a8'), false); // no promotion piece named
  const p = from('8/P6k/8/8/8/8/8/K7 w - - 0 1'); assert.ok(B.play(C, p, 'a7a8n')); assert.equal(p.sans[0], 'a8=N');
});
test('a game can run far past 1024 moves', () => {
  // random play that avoids captures and steps back from mates, checking the rebuilt board every time
  let seed = 7; const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647, g = B.newGame('w', 1);
  while (g.moves.length < 1300) {
    const p = B.position(C, g); assert.equal(p.fen(), g.fens[g.fens.length - 1]);
    const l = p.legalMoves(), pawns = l.filter(m => (p.b[m & 127] & 7) === 1 && !((m >> 17) & 1)), use = p.half > 60 && pawns.length ? pawns : l.filter(m => !((m >> 17) & 1));
    const m = (use.length ? use : l)[Math.floor(rand() * (use.length || l.length))]; g.end = null; assert.ok(B.play(C, g, C.moveUci(m)));
    if (!B.position(C, g).legalMoves().length) { g.moves.pop(); g.sans.pop(); g.fens.pop(); }
  }
  assert.ok(B.uciPosition(g).startsWith('position fen '));
});
test('she takes the best move when it matters', () => {
  const p = new C.Pos().load('r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR w KQkq - 0 9');
  for (const cp of [30996, -300, -30990]) assert.equal(B.choose(C, p, [line('f3f7', cp), line('a2a3', cp - 1)], () => .99).move, 'f3f7');
  const late = new C.Pos().load('7k/8/8/8/8/8/R7/6K1 w - - 45 80'); assert.equal(B.choose(C, late, [line('a2a3', 400), line('a2a7', 399)], () => 0).move, 'a2a3');
  assert.equal(B.choose(C, p, [], () => 0), null);
});
test('ahead, she squeezes instead of grabbing, within a limit', () => {
  const p = new C.Pos().load('7k/8/8/3p4/8/8/3R4/R5K1 w - - 0 40');
  assert.equal(B.choose(C, p, [line('d2d5', 700), line('d2g2', 690)], () => 0).move, 'd2g2'); // cuts the king off
  assert.equal(B.choose(C, p, [line('d2d5', 700), line('d2g2', 600)], () => 0).move, 'd2d5'); // too expensive
});
test('openings vary, but only between good moves', () => {
  const p = new C.Pos().load(B.START), l = [line('e2e4', 40), line('d2d4', 35), line('g1f3', 20), line('f2f3', -60)], seen = new Set();
  for (let i = 0; i < 100; i++) seen.add(B.choose(C, p, l, () => i / 100).move);
  assert.deepEqual([...seen].sort(), ['d2d4', 'e2e4', 'g1f3']);
});
test('she never repeats a line until the set is used, and never twice in a row', () => {
  const say = B.talker(Math.random); for (const k in B.SAY) { let last = ''; for (let i = 0; i < 200; i++) { const s = say(k); assert.ok(s && (s !== last || B.SAY[k].length === 1), k); last = s; } }
  const t = B.talker(Math.random), n = B.SAY.hello.length; assert.equal(new Set(Array.from({ length: n }, () => t('hello'))).size, n);
  for (const s of Object.values(B.SAY).flat()) { assert.ok(s.length <= 90, s); assert.equal((s.match(/\*/g) || []).length % 2, 0, s); assert.doesNotMatch(s, /—/); }
});
test('she talks about the right thing', () => {
  const g = (sans, end) => ({ you: 'w', sans, end }), no = () => .99;
  assert.equal(B.topic(g(['Qh5', 'Nf6']), 0, 600, no), 'blunder'); assert.equal(B.topic(g(['a3', 'Nf6']), 700, 30990, no), 'blunder');
  assert.equal(B.topic(g(['a3', 'Nf6']), 2000, 30990, no), 'mating'); assert.equal(B.topic(g(['a3', 'Bb4+']), 0, 0, () => .1), 'check');
  assert.equal(B.topic(g(['a3', 'Nf6']), 0, 0, () => .1), null); assert.equal(B.topic(g(['a3', 'Nf6']), 500, 500, no), 'crushing');
  assert.equal(B.topic(g(['a3', 'Qh4#'], { result: '0-1' }), 0, 0, no), 'win');
});
test('she notices when she takes a queen', () => {
  const g = game('e2e4 d7d5 d1g4 c8g4'); assert.equal(B.topic(g, 900, 900, () => .99), 'queen'); assert.notEqual(B.topic(game('e2e4 d7d5 a2a3 d5e4'), 0, 0, () => .1), 'queen');
});
test('the series counts forever and keeps the latest games', () => {
  const s = B.newSeries(), lost = game('f2f3 e7e5 g2g4 d8h4'), won = { ...lost, you: 'b' }, n = B.KEEP + 50;
  for (let i = 1; i <= n; i++) B.count(s, { ...lost, round: i }, '2026.12.29');
  assert.equal(s.games, n); assert.equal(s.loss, n); assert.equal(s.run, -n); assert.equal(s.past.length, B.KEEP); assert.equal(s.past.at(-1).round, n);
  B.count(s, won, 'd'); assert.equal(s.run, 1); assert.equal(s.win, 1);
  assert.equal(B.nextSide('swap', 'w'), 'b'); assert.equal(B.nextSide('swap', 'b'), 'w'); assert.equal(B.nextSide('b', 'b'), 'b');
});
test('pgn', () => {
  const s = B.count(B.newSeries(), game('f2f3 e7e5 g2g4 d8h4'), '2026.12.29'), t = B.pgn(s.past[0]);
  assert.match(t, /\[White "you"\]\n\[Black "mittens \(gk-labs\)"\]\n\[Result "0-1"\]/); assert.ok(t.endsWith('\n\n1. f3 e5 2. g4 Qh4# 0-1\n'));
});
test('a saved game comes back, and broken saves are ignored', () => {
  const g = game('e2e4 e7e5'), series = B.count(B.newSeries(), game('f2f3 e7e5 g2g4 d8h4'), 'd'), prefs = { side: 'b', ms: 4000, auto: false };
  const r = B.restore(C, JSON.stringify({ series, prefs, game: { you: 'w', round: 2, moves: g.moves, cp: 12 } }));
  assert.deepEqual(r.series, series); assert.deepEqual(r.prefs, prefs); assert.deepEqual(r.game.sans, ['e4', 'e5']); assert.equal(r.game.cp, 12);
  for (const bad of [null, '', '{', '5', '{"series":{"games":-1},"game":{"you":"w","round":1,"moves":["e2e5"]},"prefs":{"ms":9}}', '{"game":{"moves":7}}']) { const x = B.restore(C, bad); assert.equal(x.game, null); assert.equal(x.series.games, 0); assert.equal(x.prefs.ms, 1000); }
});
