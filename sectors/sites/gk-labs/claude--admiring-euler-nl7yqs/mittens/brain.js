/* mittens: how she picks a move, what she says, and the rules of a game. no page code here, so node can test it.
   C is always the api from ../chess/js/core.js */
(function (root) {
  'use strict';
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const LINES = 5; // how many moves she weighs up each turn

  // ---------- the engine's output ----------
  // mates become big scores: mate in 1 is 30998, being mated in 1 is -30998
  const MATE = 31000, isMate = cp => Math.abs(cp) > 30000;
  function parseInfo(line) {
    const m = /^info .*?\bdepth (\d+)\b.*? multipv (\d+) score (cp|mate) (-?\d+)( lowerbound| upperbound)?.*? pv (\S+)/.exec(line);
    if (!m || m[5]) return null; // a bound is not a score
    const v = +m[4];
    return { depth: +m[1], rank: +m[2], cp: m[3] === 'cp' ? v : v > 0 ? MATE - 2 * v : -MATE - 2 * v, move: m[6] };
  }
  // keeps every depth apart, so scores from different depths are never compared
  function collector() {
    const depths = new Map();
    return {
      add(line) { const i = parseInfo(line); if (!i) return; if (!depths.has(i.depth)) depths.set(i.depth, []); depths.get(i.depth)[i.rank - 1] = i; },
      // the deepest finished depth, best move first. `want` is how many lines a finished depth has
      lines(want) {
        const full = l => { for (let i = 0; i < want; i++) if (!l[i]) return false; return true; };
        const ds = [...depths.keys()].sort((a, b) => b - a), d = ds.find(k => full(depths.get(k)));
        return d === undefined ? [] : depths.get(d).slice(0, want).sort((a, b) => b.cp - a.cp);
      }
    };
  }

  // ---------- rules ----------
  // the board after the last move. it starts from the last capture or pawn move, which is all repetition needs,
  // so a game can go on for thousands of moves without growing the work (or core.js's 1024-move undo stack)
  function anchor(fens) { return fens.length - 1 - Math.min(fens.length - 1, +fens[fens.length - 1].split(' ')[4]); }
  function position(C, g) {
    const k = anchor(g.fens), p = new C.Pos().load(g.fens[k]);
    for (let i = k; i < g.moves.length; i++) p.make(p.findUci(g.moves[i]));
    return p;
  }
  function uciPosition(g) { const k = anchor(g.fens), rest = g.moves.slice(k); return 'position fen ' + g.fens[k] + (rest.length ? ' moves ' + rest.join(' ') : ''); }
  function newGame(you, round) { return { you, round, moves: [], sans: [], fens: [START], cp: 0, end: null }; }
  // plays an exact uci move. false, and nothing changes, when it isn't legal
  function play(C, g, uci) {
    if (g.end) return false;
    const p = position(C, g), legal = p.legalMoves(), m = legal.find(x => C.moveUci(x) === uci); if (!m) return false;
    const san = p.san(m, legal); p.make(m);
    g.moves.push(uci); g.sans.push(san); g.fens.push(p.fen()); g.end = ending(p);
    return true;
  }
  function ending(p) {
    if (!p.legalMoves().length) return p.inCheck(p.side) ? { result: p.side ? '1-0' : '0-1', why: 'checkmate' } : { result: '1/2-1/2', why: 'stalemate' };
    if (p.insufficient()) return { result: '1/2-1/2', why: 'not enough pieces left to win' };
    if (p.isRepetition(2)) return { result: '1/2-1/2', why: 'the same position three times' };
    if (p.half >= 100) return { result: '1/2-1/2', why: '50 moves without a capture or pawn move' };
    return null;
  }
  // 'win', 'loss' or 'draw', for the person playing
  function outcome(g) { return !g.end ? null : g.end.result === '1/2-1/2' ? 'draw' : (g.end.result === '1-0') === (g.you === 'w') ? 'win' : 'loss'; }

  // ---------- choosing a move ----------
  // the engine finds the good moves. she then picks the one that squeezes: quiet, and leaving you the fewest replies.
  // she gives up a sliver of score for that when she's ahead, and nothing at all when she's behind or can force mate
  function allowance(best, half) {
    if (isMate(best) || best < -40) return 0;
    if (half >= 40 && best > 0) return 0; // getting close to a 50 move draw: stop playing with the food
    return best < 120 ? 10 : best < 500 ? 35 : 60;
  }
  function choose(C, pos, lines, rand) {
    const best = lines[0]; if (!best) return null;
    // the first few moves are a random pick of the good ones, so no two games have to start the same way
    if (pos.full <= 4 && Math.abs(best.cp) < 100) { const ok = lines.filter(l => l.cp >= best.cp - 25); return ok[Math.floor(rand() * ok.length)]; }
    const give = allowance(best.cp, pos.half); if (!give) return best;
    let top = best, topV = -Infinity;
    for (const l of lines) {
      if (l.cp < best.cp - give || isMate(l.cp)) continue;
      const m = pos.findUci(l.move); if (!m) continue;
      const quiet = !((m >> 17) & (C.F_CAP | C.F_PROMO));
      pos.make(m); const replies = pos.legalMoves().length; pos.unmake();
      const v = l.cp - best.cp + (quiet ? give / 3 : 0) - replies * give / 40;
      if (v > topV) { topV = v; top = l; }
    }
    return top;
  }

  // ---------- attitude ----------
  // the starred-out bits are stage directions. a few lines are the original bot's, as quoted in the press: see README.md
  const SAY = {
    hello: ["Meow. I am become Mittens, the destroyer of kings.", "I like chess, hehehe.", "I exist at this chess board through all times and realities. Hehehe. Meow.", "Hi! I'm Mittens. My rating is one. Meow.", "*blinks slowly* You came to play with me? Hehehe.", "I am only a kitten. What could possibly happen? Meow.", "Abandon all hope, ye who enter here. Meow!"],
    again: ["Again? Hehehe. Meow.", "There was a game before this one. There will be one after. Meow.", "*resets the board with one paw* Hehehe.", "You returned. They always return. Meow.", "Time is a circle and I am batting it around the floor. Hehehe.", "Tomorrow, and tomorrow, and tomorrow. Meow."],
    even: ["Meow.", "Hehehe.", "*stares*", "When you gaze long into the abyss, the abyss gazes also into you. Meow.", "*watches a bird that is not there*", "I can hear your clock. You do not have a clock. Meow.", "The board is small. The dark around it is not. Meow!", "*licks paw* Take your time. I have all of it. Hehehe.", "Is that your plan? I like plans. Hehehe."],
    ahead: ["All chess players eventually crumble under my mighty paws... I mean, meow!", "*purrs ominously*", "Your pieces are getting tired. I do not get tired. Meow.", "The walls are closer than they were. Hehehe.", "*gently pushes your hopes toward the edge of the table*", "Do not be afraid. Be quiet. Meow.", "You are doing so well! Hehehe. Hehehe."],
    crushing: ["I could end this. But then what would we play with? Hehehe.", "*bats your king around a little* Meow.", "Look on my works, ye mighty, and despair. Meow!", "Every king is a mouse eventually. Hehehe.", "*purrs in a language older than chess*", "It is getting dark. I can see in the dark. Meow."],
    behind: ["*ominously* DO NOT CONTINUE. I BEG YOU... er... meow!", "*ears go flat*", "Interesting. The universe has made a mistake. Meow.", "That which does not kill me makes me hungrier. Hehehe.", "I have eight more of these. Meow."],
    blunder: ["Oh! Is that for me? Hehehe.", "*pupils get very large*", "You dropped something. Meow.", "The end began just now. Did you feel it? Hehehe.", "Thank you for the treat! Meow!", "To err is human. I am not human. Meow."],
    capture: ["*knocks it onto the floor* Meow.", "Yum. Hehehe.", "It is with the others now. Meow.", "*carries it under the sofa*", "It was looking at me. Hehehe."],
    queen: ["*knocks queen onto the floor* Your queen is gone."],
    taken: ["That was my toy. Meow.", "*counts the pieces* I will remember this.", "Keep it. Everything returns to me. Hehehe.", "Ow! ...Hehehe."],
    check: ["Peekaboo! Hehehe.", "*taps your king* Meow.", "I see him. Meow.", "Run, little king! Hehehe."],
    checked: ["*hisses* ...I mean, meow!", "You touched my king. Oh, no. Oh, no no. Meow.", "That tickles. Hehehe."],
    mating: ["It has already happened. You are only waiting to see it. Meow.", "*counts on her toes* Hehehe.", "Ask not for whom the bell tolls. It is on my collar. Meow!", "Shhh. Close your eyes. Meow."],
    promote: ["*a pawn puts on a crown* Hehehe.", "Look! Another queen! Meow!"],
    win: ["It looks like I won, hehehe.", "Good night, sweet prince. Meow.", "*curls up on your king and falls asleep*", "This is the way your game ends. Meow. Hehehe.", "Another king for my collection. Meow!"],
    resign: ["Leaving so soon? The door is only painted on. Hehehe.", "You stopped. I do not stop. Meow.", "*waves one tiny paw* Bye-bye. Hehehe."],
    loss: ["No. No no no. ...Meow?", "*the lights flicker* Again.", "You have beaten a kitten. I hope you are proud. Meow.", "In this reality, you win. There are others. Hehehe."],
    draw: ["Nobody wins. Nobody ever does. Meow.", "*pushes the board off the table* Draw. Hehehe.", "We could stay here forever. Shall we? Meow."]
  };
  // hands out lines at random and never the same one until the whole set has been used
  function talker(rand) {
    const bags = {}, last = {};
    return kind => {
      if (!bags[kind] || !bags[kind].length) { bags[kind] = SAY[kind].slice(); if (bags[kind].length > 1) bags[kind] = bags[kind].filter(l => l !== last[kind]); }
      const b = bags[kind]; return last[kind] = b.splice(Math.floor(rand() * b.length), 1)[0];
    };
  }
  // the piece her last move captured, lowercase, or ''
  function hersTook(g) {
    const n = g.moves.length, rows = n && g.fens[n - 1].split(' ')[0].split('/').map(r => r.replace(/\d/g, d => '.'.repeat(d))), to = n && g.moves[n - 1].slice(2, 4);
    const ch = n ? rows[8 - to[1]]['abcdefgh'.indexOf(to[0])] : '.'; return ch === '.' ? '' : ch.toLowerCase();
  }
  // what's worth talking about after her move. null means she stays quiet.
  // before and after are scores from her side, on either side of your move
  function topic(g, before, after, rand) {
    const took = (g.moves && g.fens && hersTook(g)) || '';
    const n = g.sans.length, hers = g.sans[n - 1] || '', yours = g.sans[n - 2] || '';
    if (g.end) { const o = outcome(g); return o === 'loss' ? 'win' : o === 'win' ? 'loss' : 'draw'; }
    if (yours && after - before >= 200 && before < 900 && after > -50) return 'blunder';
    if (after > 30000 && before <= 30000) return 'mating';
    if (hers.includes('=')) return 'promote';
    if (took === 'q') return 'queen';
    if (hers.includes('+') && rand() < .6) return 'check';
    if (yours.includes('+') && rand() < .6) return 'checked';
    if (hers.includes('x') && rand() < .4) return 'capture';
    if (yours.includes('x') && rand() < .3) return 'taken';
    if (rand() < .72) return null;
    return after < -80 ? 'behind' : after < 90 ? 'even' : after < 450 ? 'ahead' : 'crushing';
  }

  // ---------- the endless series ----------
  const KEEP = 200; // finished games kept for copying. the record itself has no limit
  function newSeries() { return { games: 0, win: 0, loss: 0, draw: 0, run: 0, plies: 0, longest: 0, past: [] }; }
  // counts a finished game. run is the current streak: above zero is yours, below is hers
  function count(s, g, date) {
    const o = outcome(g); s.games++; s[o]++; s.plies += g.moves.length; s.longest = Math.max(s.longest, Math.ceil(g.moves.length / 2));
    s.run = o === 'draw' ? 0 : o === 'win' ? Math.max(0, s.run) + 1 : Math.min(0, s.run) - 1;
    s.past.push({ round: g.round, you: g.you, result: g.end.result, why: g.end.why, date, sans: g.sans.join(' ') });
    if (s.past.length > KEEP) s.past.splice(0, s.past.length - KEEP);
    return s;
  }
  function nextSide(pref, last) { return pref === 'w' || pref === 'b' ? pref : last === 'w' ? 'b' : 'w'; }
  function pgn(p) {
    const you = 'you', her = 'mittens (gk-labs)', tag = (k, v) => '[' + k + ' "' + v + '"]\n';
    const moves = (p.sans ? p.sans.split(' ') : []).map((m, i) => (i % 2 ? '' : i / 2 + 1 + '. ') + m);
    return tag('Event', 'endless games with mittens') + tag('Site', 'gk-labs') + tag('Date', p.date) + tag('Round', p.round) + tag('White', p.you === 'w' ? you : her) + tag('Black', p.you === 'w' ? her : you) + tag('Result', p.result) + tag('Termination', p.why) + '\n' + [...moves, p.result].join(' ') + '\n';
  }
  // reads what the browser saved. anything broken is dropped, never trusted
  function restore(C, text) {
    let d = null; try { d = JSON.parse(text); } catch {}
    const out = { series: newSeries(), game: null, prefs: { side: 'swap', ms: 1000, auto: true } }; if (!d || typeof d !== 'object') return out;
    const s = d.series, num = v => Number.isSafeInteger(v) && v >= 0;
    if (s && ['games', 'win', 'loss', 'draw', 'plies', 'longest'].every(k => num(s[k])) && Number.isSafeInteger(s.run) && s.win + s.loss + s.draw === s.games)
      out.series = { ...newSeries(), ...s, past: Array.isArray(s.past) ? s.past.filter(p => p && typeof p.sans === 'string' && /^(1-0|0-1|1\/2-1\/2)$/.test(p.result) && /^[wb]$/.test(p.you)) : [] };
    const p = d.prefs || {};
    if (['swap', 'w', 'b'].includes(p.side)) out.prefs.side = p.side; if ([300, 1000, 4000].includes(p.ms)) out.prefs.ms = p.ms; if (typeof p.auto === 'boolean') out.prefs.auto = p.auto;
    const g = d.game;
    if (g && /^[wb]$/.test(g.you) && num(g.round) && Array.isArray(g.moves)) { const n = newGame(g.you, g.round); if (g.moves.every(m => play(C, n, m)) && !n.end) { n.cp = Number.isFinite(g.cp) ? g.cp : 0; out.game = n; } }
    return out;
  }

  const api = { START, LINES, KEEP, SAY, parseInfo, collector, position, uciPosition, newGame, play, ending, outcome, allowance, choose, talker, topic, newSeries, count, nextSide, pgn, restore, isMate };
  if (typeof module !== 'undefined') module.exports = api; else root.Mittens = api;
})(this);
