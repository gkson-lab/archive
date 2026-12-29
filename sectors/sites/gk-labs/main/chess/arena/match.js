// bots, openings and the rules of a match. no page code here, so tools can use it too
(function (root) {
  'use strict';
  // elo: the level stockfish is held back to
  const BOTS = [
    { id: 'net8', name: 'axiom today', note: 'net 8, the one playing on lichess. twice as wide as net 6' },
    { id: 'net6', name: 'axiom net 6', note: 'the sixth neural net, and the first to see what is in danger. net 7 was not better' },
    { id: 'net4', name: 'axiom net 4', note: 'the fourth neural net. net 5 was never finished' },
    { id: 'net3', name: 'axiom net 3', note: 'the third neural net' },
    { id: 'net2', name: 'axiom net 2', note: 'the second neural net' },
    { id: 'net1', name: 'axiom net 1', note: 'the first neural net' },
    { id: 'classic', name: 'axiom classic', note: 'the first version, before neural nets. the weakest axiom' },
    { id: 'sf1400', name: 'stockfish 1400', note: 'held back to about 1400', elo: 1400 },
    { id: 'sf1800', name: 'stockfish 1800', note: 'held back to about 1800', elo: 1800 },
    { id: 'sf2200', name: 'stockfish 2200', note: 'held back to about 2200', elo: 2200 },
    { id: 'sf2600', name: 'stockfish 2600', note: 'held back to about 2600', elo: 2600 },
    { id: 'sf3000', name: 'stockfish 3000', note: 'held back to about 3000', elo: 3000 },
    { id: 'sf', name: 'stockfish full strength', note: 'not held back. the small browser build of stockfish 18' }
  ];
  const OPENINGS = [
    ['italian game', 'e2e4 e7e5 g1f3 b8c6 f1c4 f8c5'], ['ruy lopez', 'e2e4 e7e5 g1f3 b8c6 f1b5 a7a6'], ['scotch game', 'e2e4 e7e5 g1f3 b8c6 d2d4 e5d4'],
    ['petrov defense', 'e2e4 e7e5 g1f3 g8f6'], ['sicilian, najdorf', 'e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6'], ['sicilian, open', 'e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4 g8f6'],
    ['french defense', 'e2e4 e7e6 d2d4 d7d5 b1c3 g8f6'], ['caro-kann defense', 'e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4'], ['scandinavian defense', 'e2e4 d7d5 e4d5 d8d5 b1c3 d5a5'],
    ["queen's gambit declined", 'd2d4 d7d5 c2c4 e7e6 b1c3 g8f6'], ['slav defense', 'd2d4 d7d5 c2c4 c7c6 g1f3 g8f6'], ["king's indian defense", 'd2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6'],
    ['nimzo-indian defense', 'd2d4 g8f6 c2c4 e7e6 b1c3 f8b4'], ['grünfeld defense', 'd2d4 g8f6 c2c4 g7g6 b1c3 d7d5'], ['english opening', 'c2c4 e7e5 b1c3 g8f6'], ['london system', 'd2d4 d7d5 g1f3 g8f6 c1f4 e7e6']
  ];
  const bot = id => BOTS.find(b => b.id === id);
  // how the game stands after these moves: null while it goes on
  function ending(C, moves) {
    const p = C.buildPos(null, moves), l = p.legalMoves();
    if (!l.length) return p.inCheck(p.side) ? { result: p.side ? '1-0' : '0-1', why: 'checkmate' } : { result: '1/2-1/2', why: 'stalemate' };
    if (p.insufficient()) return { result: '1/2-1/2', why: 'not enough pieces left to win' };
    if (p.half >= 100) return { result: '1/2-1/2', why: '50 moves without a capture or pawn move' };
    if (p.isRepetition(2)) return { result: '1/2-1/2', why: 'the same position three times' };
    return null;
  }
  // each opening is played twice, with the bots swapping colours
  function pairing(order, n) { return { opening: OPENINGS[order[(n >> 1) % order.length]], firstIsWhite: n % 2 === 0 }; }
  function shuffled(rand) { const a = OPENINGS.map((_, i) => i); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  function pgn(g) {
    const tag = (k, v) => '[' + k + ' "' + v + '"]\n'; let s = tag('Event', 'axiom arena') + tag('Date', g.date) + tag('Round', g.round) + tag('White', g.white) + tag('Black', g.black) + tag('Result', g.result) + tag('TimeControl', g.ms / 1000 + ' seconds a move') + '\n';
    return s + g.sans.map((m, i) => (i % 2 ? '' : i / 2 + 1 + '. ') + m).join(' ') + ' ' + g.result + '\n';
  }
  const api = { BOTS, OPENINGS, bot, ending, pairing, shuffled, pgn };
  if (typeof module !== 'undefined') module.exports = api; else root.Match = api;
})(this);
