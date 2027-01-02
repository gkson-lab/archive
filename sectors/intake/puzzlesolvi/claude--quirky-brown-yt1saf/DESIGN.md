# puzzlesolvi design contract

follows the antislop template and gk chess's contract, so the two read as one family.

Mode: GAME & INTERACTIVE. Dial: ENERGY 2 / RHYTHM 3 / MOTION 1 (only system transitions).

## 1. context
- **who:** someone playing a bot or a puzzle in another app. they look at the island for under a second.
- **job:** say the move first. then how good it is. then what else there was.

## 2. what we are not
- **idea:** a quiet board and a loud grader. colour is spent only on grades.
- **voice:** lowercase, plain, short. no hype, no em dashes.
- **not:** a dashboard, a card wall, onboarding slides, a made-up rating. every number shown comes from the engine.

| technique | why it's here |
|---|---|
| move text in the minimal island | ios takes the island for its recording dot, so the smallest slot has to carry the answer |
| board with an arrow | faster than reading notation |
| grade badge | same mark and colour as gk chess, never colour alone |
| pop out on your turn | you don't have to press the island. can be turned off |
| board edge to edge in the app | it's the thing you check when something looks wrong |

## 3. palette
gk chess tokens: canvas `#0b0b0d`, raised `#1a1a1f`, text `#f3f1ec` (17.4:1), muted `#a6a3ab` (7.9:1), accent `#8fd3ff` (12.1:1),
error `#ff8fa3`, squares `#dcd8cf` / `#65707f`. grade colours are in `Shared/Advice.swift`, marks on them in canvas, 6.5:1 or more.

## 4. type and shape
new york for the wordmark, san francisco for everything else (13, 15, 17, 20, 28, 34). controls are capsules or full-width rows at
least 52pt tall, content has no boxes. spacing on a 4pt base.

## 5. states
off, looking for a board, unknown piece set, your move, bot's move (with the grade of what you just played), over, live
activities turned off. forgetting piece sets takes two presses.
