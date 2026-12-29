// plays mittens against stockfish held back to a rating, to check that her style doesn't make her weak.
// node mittens/tests/match.js [rating=2600] [games=10] [ms a move=200]
'use strict';
const { spawn } = require('node:child_process'), path = require('node:path');
const C = require('../../chess/js/core.js')(false), B = require('../brain.js');
const [elo = 2600, games = 10, ms = 200] = process.argv.slice(2).map(Number);
function engine(options) {
  const p = spawn(process.execPath, ['stockfish.js'], { cwd: path.join(__dirname, '../../chess/arena/engines'), stdio: ['pipe', 'pipe', 'inherit'] }); let buf = '', hear = null;
  p.stdout.on('data', d => { buf += d; const l = buf.split('\n'); buf = l.pop(); l.forEach(x => hear && hear(x.trim())); });
  const until = (cmds, word, each) => new Promise(ok => { hear = l => { if (each) each(l); if (l.startsWith(word)) { hear = null; ok(l); } }; cmds.forEach(c => p.stdin.write(c + '\n')); });
  return { ready: until(['uci'], 'uciok').then(() => until([...options, 'isready'], 'readyok')), until, close: () => p.kill() };
}
(async () => {
  const her = engine(['setoption name MultiPV value ' + B.LINES]), foe = engine(['setoption name UCI_LimitStrength value true', 'setoption name UCI_Elo value ' + elo]);
  await her.ready; await foe.ready; const s = B.newSeries(); let styled = 0, turns = 0;
  for (let n = 1; n <= games; n++) {
    const g = B.newGame(n % 2 ? 'w' : 'b', n); await her.until(['ucinewgame', 'isready'], 'readyok'); await foe.until(['ucinewgame', 'isready'], 'readyok');
    while (!g.end) {
      const p = B.position(C, g); let move;
      if ((g.moves.length % 2 ? 'b' : 'w') === g.you) move = (await foe.until([B.uciPosition(g), 'go movetime ' + ms], 'bestmove')).split(' ')[1];
      else { const c = B.collector(), l = await her.until([B.uciPosition(g), 'go movetime ' + ms], 'bestmove', x => c.add(x)); const lines = c.lines(Math.min(B.LINES, p.legalMoves().length)); move = (B.choose(C, p, lines, Math.random) || { move: l.split(' ')[1] }).move; turns++; if (lines[0] && move !== lines[0].move) styled++; }
      if (!B.play(C, g, move)) throw new Error('illegal move ' + move + ' in ' + B.uciPosition(g));
    }
    B.count(s, g, ''); console.log('game', n, B.outcome(g) === 'loss' ? 'mittens won' : B.outcome(g) === 'win' ? 'mittens lost' : 'draw', g.end.why, Math.ceil(g.moves.length / 2), 'moves');
  }
  console.log('mittens against stockfish ' + elo + ': ' + s.loss + ' won, ' + s.draw + ' drawn, ' + s.win + ' lost. she picked a move that was not the top one ' + styled + ' times in ' + turns);
  her.close(); foe.close();
})().catch(e => { console.error(e); process.exit(1); });
