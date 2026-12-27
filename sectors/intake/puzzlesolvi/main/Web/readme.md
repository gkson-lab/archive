the browser version. `site/` is the whole page: static files, no server part, and no frame leaves the browser.
`sh Web/build.sh` rebuilds `core.js` and `core.wasm` from `Core/` (needs emscripten).

it's meant to sit behind a login. the server has to send, for every file under it:
- content-security-policy: `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; media-src 'self' blob:; img-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
- permissions-policy: must allow `display-capture=(self)` and `picture-in-picture=(self)`
- cache-control: `private, no-cache`
