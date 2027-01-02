the browser version. `site/` is the whole page: static files, no server part, and no frame leaves the browser.
`sh Web/build.sh` rebuilds `core.js` and `core.wasm` from `Core/` (needs emscripten).

on an iphone: tap watch my screen, then float it, open the puzzle, and keep the floating window off the board.
- **the green dot** in the floating window blinks while the page is awake. if it stands still, the phone froze the page.
- **let my music play** is off to start with: the page plays a sound too quiet to hear, because ios freezes a silent page once another app is in front. that
  sound can pause your music. tick it to keep the music. if the phone then freezes the page, it's turned off again and the page says so.
- the small text at the bottom counts what happened, for a bug report.

`node Tests/test_web.cjs` tests the page in a real browser, and `Tests/test_phone.py` the board finder on iphone screens. what ios does with a page in the back can only be tested on a phone.

the server has to send, for every file under it:
- content-security-policy: `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; media-src 'self' blob:; img-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
- permissions-policy: must allow `display-capture=(self)` and `picture-in-picture=(self)`
- cache-control: `private, no-cache`
