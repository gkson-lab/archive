// node --test mittens/tests/page.test.js   (needs playwright and its chromium)
'use strict';
const { describe, test: one, before, after } = require('node:test'), assert = require('node:assert/strict'), http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const { chromium } = require('playwright');
const ROOT = process.env.SITE ? path.resolve(process.env.SITE) : path.join(__dirname, '../..'), TYPE = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.woff2': 'font/woff2' };
let server, browser, url;
describe('mittens', { concurrency: 3 }, () => {
const test = one;
before(async () => {
  server = http.createServer((q, r) => { let f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); if (f.endsWith('/')) f += 'index.html'; fs.readFile(f, (e, d) => { r.writeHead(e ? 404 : 200, { 'content-type': TYPE[path.extname(f)] || 'text/plain' }); r.end(e ? '' : d); }); });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok)); url = 'http://127.0.0.1:' + server.address().port + '/mittens/'; browser = await chromium.launch();
});
after(async () => { await browser.close(); server.close(); });

async function open(t, saved, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, ...opts }), p = await ctx.newPage(), errors = []; t.after(() => ctx.close());
  p.on('pageerror', e => errors.push(e.message)); p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); }); p.errors = errors;
  if (opts.before) await opts.before(p);
  if (saved) await p.addInitScript(s => { if (!localStorage.getItem('gk-mittens')) localStorage.setItem('gk-mittens', s); }, JSON.stringify(saved));
  await p.goto(url); return p;
}
const fast = { side: 'w', ms: 300, auto: false }, at = (you, moves, prefs = fast, series) => ({ prefs: { ...fast, ...prefs }, series, game: { you, round: 1, moves: moves.split(' '), cp: 0 } });
const sq = n => '#board [data-sq="' + n + '"]', turn = (p, n) => p.waitForFunction(k => document.querySelectorAll('.mv').length === k && /your move|is over/.test(document.getElementById('status').textContent), n, { timeout: 60000 });
const state = p => p.evaluate(() => JSON.parse(localStorage.getItem('gk-mittens')));
const FOOL = 'f2f3 e7e5 g2g4', SCHOLAR = 'e2e4 e7e5 d1h5 b8c6 f1c4 g8f6';

test('click, drag and keyboard all move, she answers, and a reload carries on', async t => {
  const p = await open(t, { prefs: fast });
  await p.click(sq('e2')); assert.equal(await p.locator('.sq.target').count(), 2); await p.click(sq('e4')); await turn(p, 2);
  const a = await p.locator(sq('d2')).boundingBox(), b = await p.locator(sq('d3')).boundingBox();
  await p.mouse.move(a.x + 20, a.y + 20); await p.mouse.down(); await p.mouse.move(b.x + 20, b.y + 20, { steps: 5 }); await p.mouse.up(); await turn(p, 4);
  assert.equal(await p.locator('.drag-ghost').count(), 0);
  await p.focus(sq('d3')); for (const k of ['ArrowDown', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'Enter', 'ArrowUp', 'Enter']) await p.keyboard.press(k); await turn(p, 6);
  const s = await state(p); assert.deepEqual([s.game.moves[0], s.game.moves[2], s.game.moves[4]], ['e2e4', 'd2d3', 'h2h3']);
  await p.reload(); await turn(p, 6); assert.deepEqual((await state(p)).game.moves, s.game.moves);
  await p.click('#nav-first'); assert.equal(await p.locator('.sq.last').count(), 0); await p.click(sq('a2')); assert.ok(await p.isDisabled('#nav-last')); assert.deepEqual(p.errors, []);
});
test('as black, she opens and the board is turned round', async t => {
  const p = await open(t, { prefs: { ...fast, side: 'b' } }); await turn(p, 1); assert.equal(await p.locator('.sq').first().getAttribute('data-sq'), 'h1'); assert.deepEqual(p.errors, []);
});
test('she finds the mate, the score counts it, and the next game starts by itself', async t => {
  const p = await open(t, at('w', FOOL, { auto: true, side: 'swap' })); await p.waitForSelector('#over:not([hidden])', { timeout: 60000 });
  assert.equal(await p.textContent('#over-title'), 'mittens wins'); assert.equal(await p.textContent('#n-loss'), '1'); assert.match(await p.textContent('#next'), /\(\d+\)/); assert.equal(await p.locator('#past li').count(), 1);
  await p.waitForFunction(() => document.getElementById('round').textContent === 'game 2 of infinity', null, { timeout: 20000 }); await turn(p, 1); // black this time
  const s = await state(p); assert.equal(s.series.games, 1); assert.equal(s.game.you, 'b'); assert.deepEqual(p.errors, []);
});
test('you can beat her, look back without being rushed, and start the next one', async t => {
  const p = await open(t, at('w', SCHOLAR, { auto: true })); await turn(p, 6); await p.click(sq('h5')); await p.click(sq('f7')); await p.waitForSelector('#over:not([hidden])');
  assert.equal(await p.textContent('#over-title'), 'you beat mittens'); assert.equal(await p.textContent('#n-win'), '1');
  await p.click('#nav-prev'); assert.equal(await p.textContent('#next'), 'next game'); await p.click('#next'); await turn(p, 0); assert.equal(await p.textContent('#round'), 'game 2 of infinity'); assert.deepEqual(p.errors, []);
});
test('promotion asks which piece', async t => {
  const p = await open(t, at('w', 'a2a4 b7b5 a4b5 a7a6 b5a6 c8b7 a6b7 h7h5')); await turn(p, 8); await p.click(sq('b7')); await p.click(sq('a8')); await p.click('.promo [aria-label="knight"]'); await turn(p, 10);
  assert.equal((await state(p)).game.moves[8], 'b7a8n'); assert.deepEqual(p.errors, []);
});
test('resigning takes two presses, also while she thinks', async t => {
  const p = await open(t, { prefs: { ...fast, ms: 4000 } }); await p.click(sq('e2')); await p.click(sq('e4')); await p.click('#resign'); assert.ok(await p.isHidden('#over')); await p.click('#resign');
  assert.equal(await p.textContent('#over-sub'), 'you resigned, 1 move'); await p.click('#next'); await p.click(sq('d2')); await p.click(sq('d4')); await turn(p, 2);
  assert.equal((await state(p)).game.moves[0], 'd2d4'); assert.deepEqual(p.errors, []);
});
test('when the engine fails she says so, and trying again keeps the game', async t => {
  let down = true; const p = await open(t, { prefs: fast }, { before: p => p.route('**/stockfish.js', r => down ? r.abort() : r.continue()) });
  await p.waitForSelector('#broken:not([hidden])'); await p.click('#retry'); await p.click(sq('e2')); await p.click(sq('e4')); await p.waitForSelector('#broken:not([hidden])'); down = false; await p.click('#retry'); await turn(p, 2);
  assert.ok(await p.isHidden('#broken')); assert.equal((await state(p)).game.moves[0], 'e2e4');
});
test('works without storage: the score survives from game to game', async t => {
  const p = await open(t, null, { before: p => p.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } })) });
  for (let i = 1; i < 3; i++) { await p.click('#resign'); await p.click('#resign'); assert.equal(await p.textContent('#n-loss'), String(i)); await p.click('#next'); } assert.deepEqual(p.errors, []);
});
test('fits every screen, with controls big enough to tap', async t => {
  for (const [width, height] of [[320, 568], [390, 844], [820, 1180], [1024, 768], [1280, 720], [1920, 1080]]) {
    const p = await open(t, null, { viewport: { width, height } }); await p.waitForSelector('.piece');
    const r = await p.evaluate(() => ({ wide: document.documentElement.scrollWidth - innerWidth, small: [...document.querySelectorAll('.btn, .seg label, .switch')].filter(e => e.offsetParent && e.offsetHeight < 44).length, board: document.getElementById('wrap').getBoundingClientRect().toJSON() }));
    assert.ok(r.wide <= 0, width + ' scrolls sideways by ' + r.wide); assert.equal(r.small, 0); assert.ok(r.board.bottom <= height, width + 'x' + height + ' board ends at ' + r.board.bottom); assert.ok(r.board.width >= 250, 'board ' + r.board.width);
  }
});
test('on a phone the result and the countdown are on screen, and the buttons stay on one row', async t => {
  const p = await open(t, at('w', FOOL, { auto: true }), { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }); await p.waitForSelector('#over:not([hidden])', { timeout: 60000 });
  assert.ok((await p.locator('#nav-first').boundingBox()).width >= 44); const n = await p.locator('#next').boundingBox(); assert.ok(n.y + n.height <= 844, 'next button ends at ' + (n.y + n.height)); assert.equal((await p.locator('#resign').boundingBox()).y, (await p.locator('#nav-first').boundingBox()).y);
  await p.tap('#next'); await p.tap(sq('e2')); await p.tap(sq('e4')); await turn(p, 2); assert.deepEqual(p.errors, []);
});
});
