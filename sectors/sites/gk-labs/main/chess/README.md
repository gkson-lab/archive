# axiom live

the live page for **axiom**, the gk-labs chess engine. it shows the game axiom is playing on lichess with every move
graded, its rating, all-time move grades, training progress and recent games.

- **from lichess, in the browser:** the live game, clocks, rating, results. no key needed.
- **graded in the browser:** the moves of the game on the board, by `js/core.js` in a worker.
- **from `axiom.json` on the `axiom-data` branch:** all-time grades and training. written by the engine's own machines.
  when it stops updating, the page says when it was last seen.

`js/core.js` is the engine and grader from gk chess, the playable game that used to live here. that version is still in
the git history. pieces and fonts keep their own licenses in `pieces/` and `fonts/`.
