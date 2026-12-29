# mittens

endless chess against mittens. lives at https://gklabs.studio/mittens/. static files.

the real mittens is a chess.com bot. chess.com has no way for another site to play its bots, so this is a fan-made version:
own move picker, on top of stockfish, talking the way she does. the page says so.

## how she plays

1. stockfish 18 (`../chess/arena/engines/`, shared with the arena) finds her five best moves.
2. `choose()` in `brain.js` picks one. when she's ahead she may give up a sliver of score (0.1 to 0.6 pawns) for a quiet
   move that leaves you fewer replies. when she's behind, can force mate, or the 50 move draw gets close, she plays the top move.
3. in her first four moves she picks at random among moves within 0.25 pawns, so games start differently.

## endless

- a new game starts by itself 10 seconds after the last one ends ("never stop"). looking through the moves cancels the countdown.
- the record, streak and last 200 games are in `localStorage` under `gk-mittens`, along with the game in progress. a reload carries on.
- one game can be any length: the board is rebuilt from the last capture or pawn move, so nothing grows with it.

## files

| file | what |
|---|---|
| `brain.js` | rules of a game, move picking, her lines, the record, pgn, saving. no page code |
| `mittens.js` | the page: engine worker, board, input, drawing |
| `mittens.css` | the layout. everything else comes from `../chess/css/` |
| `pack.sh` | makes a folder that works on any site by itself |

## design

follows `../chess/DESIGN.md` (palette, type, board, controls). there is no eval bar: what she says
tells you how it's going. the only motion is the piece slide, off with `prefers-reduced-motion`.

her voice breaks the site's lowercase rule on purpose, because it's hers: a sweet kitten who is also the end of all things.
short sentences, "meow", "hehehe", and stage directions between stars (shown in grey italics). add more in `SAY` in `brain.js`.

these are the original bot's lines, as quoted by the deseret news, yahoo news and chess.com's forums and blogs:
"i am become mittens, the destroyer of kings", "i like chess, hehehe", "i exist at this chess board through all times and
realities", "all chess players eventually crumble under my mighty paws", "do not continue. i beg you", "your queen is gone"
and "it looks like i won, hehehe". the rest are written for this page, some riffing on old books.

there is no portrait. chess.com's mittens picture is their artwork, so it isn't used here.

## publishing

gklabs.studio is a cloudflare worker (`gklabs-site`) that serves files from its `SITE` kv store. `mittens/pack.sh out` puts the
page and the parts it shares with chess in `out/mittens/`. every file goes in under its path (`mittens/index.html`, ...) with
metadata `{ct, etag}`: the content type and the md5. the page needs a worker and webassembly, so the content security policy for
`/mittens/*` must allow `worker-src 'self'` and `script-src 'self' 'wasm-unsafe-eval'`.

## tests

```
node --test mittens/tests/brain.test.js      # rules, picking, lines, record, saving
node --test mittens/tests/page.test.js       # the real page in chromium (needs playwright)
SITE=out node --test mittens/tests/page.test.js   # the same, on a packed copy
node mittens/tests/match.js 2600 10 200      # strength: rating, games, ms a move
```
