# axiom live

the live page for **axiom**, the gk-labs chess engine. it shows the game axiom is playing on lichess with every move
graded, its rating, all-time move grades, training progress and recent games.

- **from lichess, in the browser:** the live game, clocks, rating, results. no key needed.
- **graded in the browser:** the moves of the game on the board, by `js/core.js` in a worker.
- **from `axiom.json` on the `axiom-data` branch:** all-time grades and training. written by the engine's own machines.
  when it stops updating, the page says when it was last seen.

`js/core.js` is the engine and grader from gk chess, the playable game that used to live here. that version is still in
the git history. pieces and fonts keep their own licenses in `pieces/` and `fonts/`.

## arena

`arena/` lets a visitor play two bots against each other: today's axiom, its older versions, or stockfish at several
levels. everything runs in the browser. the files are made by `web/pack.sh` in the engine's repo, so change them there.
`arena/engines/stockfish.*` is the unchanged stockfish.js 18 by the stockfish team and nathan rugg (gpl v3, see
`arena/engines/stockfish-license.txt`; source: https://github.com/nmrugg/stockfish.js/tree/v18.0.0). it is only an
opponent there and is not part of axiom.

## statistics

`stats/` shows axiom's nets running live in the browser, an estimated rating for every game from a second engine, exact
numbers with filters, training, every game and the log. `net.js` does the engine's own whole-number sums, so its scores are
exactly the engine's. `stats.js` draws the page. it reads the live game from lichess and everything else from `stats.json`,
`axiom.json` and `nets/` on the `axiom-data` branch, which the engine's repo writes every 3 minutes (`tools/live.sh`).

the estimate: stockfish 18 judges finished games only. it never plays for axiom or trains it. how it is made and how far
off it can be is in the engine's readme and on the page. tests are in the engine's repo: `web/stats_test.js`,
`tools/stats_test.py` and `tools/net_test.js`.
