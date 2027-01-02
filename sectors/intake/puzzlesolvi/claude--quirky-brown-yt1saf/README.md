# puzzlesolvi

an iphone app that watches your screen, finds the chess board, and puts the best move in the dynamic island and
on the lock screen. every move gets a grade (brilliant, great, best, blunder...), and so does the move you just played.
for puzzles and games against bots. using it against people is cheating and gets accounts banned.

everything runs on the phone: no server, no account, frames are never saved.

## windows

get `puzzlesolvi-windows.zip` from the newest windows [release](https://github.com/gkson-lab/puzzlesolvi/releases), extract it, and run `start.bat`. it's an
overlay: an arrow on the game, and a small bar that docks to the board (drag it to put it elsewhere).

- **move type:** best, brilliant, great, tricky, good, mistake, blunder. if there's none in the position it says so and shows the closest.
- **speed:** in games fast 0.15 s, normal 0.3 s, deep 1.2 s a move. asking for a brilliant or a blunder takes twice as long, since every move gets graded.
  puzzles can need more: up to 0.3 s, 1 s and 4 s, and three times that while a promised mate is missing.
- **puzzle mode:** reads the words around the board ("white to move", "mate in 2", the coach's bubble) with windows' own offline
  text recognition, takes the side and the goal from them, and shows the whole solution.
- **plays like:** a slider from 100 to 3200. all the way right is full strength. from 1320 up it's stockfish's own limiter, below that the app adds slips,
  tuned by matches (`Tests/tools/tune_elo.cpp`). it's an engine's scale, so it won't match a site's ratings exactly.
- it stops thinking as soon as the answer is clear, in puzzles and in games, so the speed setting is the most it takes, not what it always takes
  (`Tests/tools/puzzle_speed.cpp` and `game_speed.cpp` measure it).
- **bullet:** looks at the board 40 times a second and thinks 0.08 s a move.
- **the … menu:** arrow on or off, board upside down, other side's turn, forget learned pieces.

it isn't code signed, so windows asks once: more info, run anyway. needs windows 10 (2004) or newer.

the zip comes with stockfish 19, which runs next to the app on all but two of your cpu threads. without it the built-in stockfish 11 does the work.
it's for bots, puzzles and practice: sites ban people for using an engine against other players.

it only ever looks at display 1. when a piece isn't clear it says so and gives no move, it never fills one in.

a screen grab is wiped from memory as soon as the board has been read, and never touches the disk. it only keeps your settings
and the piece shapes it has learned (`%LOCALAPPDATA%\puzzlesolvi`, 200 kb at most). its own window and arrow don't show up in screen captures, or it would read its own board.

## install on an iphone

get `puzzlesolvi.ipa` from the newest [release](https://github.com/gkson-lab/puzzlesolvi/releases). it's unsigned, so it has
to go through a sideloader that signs it with your apple id:

- **windows:** [sideloadly](https://sideloadly.io). plug the phone in, drop the ipa in, start.
- **on the phone:** sidestore or altstore, if you already have one. when it asks about app extensions, **keep them**.
  the screen reader and the live activity are extensions.

then on the phone: settings, privacy & security, developer mode, on. and settings, general, vpn & device management, trust
your apple id. with a free apple id the app has to be re-signed every 7 days.

## use

1. open puzzlesolvi, press **start watching**, then start broadcast.
2. go to your chess app. if it says it can't read the pieces, open a new game once from the starting position so it can
   learn what the pieces look like. the lichess default set is built in.
3. play. the move shows up in the island, and pops out when it's your turn.

if it reads the board upside down or has the wrong side to move (possible when it joins halfway through), there are two
buttons for that in the app. it can't know about castling rights or en passant from before it started watching.

## how it works

| part | what it does |
|---|---|
| `Broadcast/` | screen recording extension. shrinks frames, sends them to the app over loopback |
| `Core/vision.cpp` | finds the board, reads the pieces, learns new sets |
| `Core/engine.cpp` | follows the game, runs stockfish 11, grades moves with gk chess's rules |
| `App/` | keeps it all running in the background, and the one screen |
| `Windows/` | the windows app |
| `Widget/`, `Shared/` | the live activity |

`make -j4 && python3 Tests/test_core.py` (and `test_modes.py`, `test_desktop.py`, `test_pieces.py`, `test_play.py`, `test_session.py`, `test_screens.py`, `test_big.py`, `test_phone.py`, and `make_screen.py` then `test_patch.py`) tests the core (needs node with playwright, python-chess and pillow). `node Tests/test_web.cjs` tests the browser version. github
actions builds the ipa on every push to main.

## license

gpl v3, because stockfish is (`Core/stockfish/Copying.txt`). pieces are cburnett, gpl v2 or later (`Tests/pieces/LICENSE.md`).
