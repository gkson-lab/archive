// the browser version in a real browser, with a made up screen to share: the puzzle is read while the page is in the back, covered boards say so, and a page the phone froze recovers.
// usage: node Tests/test_web.cjs     (needs Web/site built)
const { chromium, devices } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), { execFileSync } = require('child_process');
const site = path.join(__dirname, '..', 'Web', 'site'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'web')); let bad = 0;
const ok = (v, name, info = '') => { if (!v) bad++; console.log(v ? 'ok  ' : 'FAIL', name, v ? '' : info); };
const puzzle = { fen: '6rk/6pp/8/6N1/8/8/8/6K1 w - - 0 1', bottom: 'w', theme: 'green', bar: 1, top: 180 };
const jobs = [{ ...puzzle, out: tmp + '/site.png' }, { ...puzzle, theme: 'brown', bar: 0, top: 170, out: tmp + '/app.png' }, { ...puzzle, pip: [200, 200, 190], out: tmp + '/covered.png' }];
execFileSync('node', [path.join(__dirname, 'render.cjs')], { input: JSON.stringify(jobs) });
const csp = fs.readFileSync(path.join(__dirname, '..', 'Web', 'readme.md'), 'utf8').match(/content-security-policy: `([^`]+)`/)[1], type = { html: 'text/html', js: 'text/javascript', wasm: 'application/wasm', png: 'image/png' };
const srv = http.createServer((q, s) => { const u = q.url === '/' ? '/index.html' : q.url, f = u.startsWith('/shot/') ? tmp + u.slice(5) : site + u; if (!fs.existsSync(f)) return s.writeHead(404).end(); s.writeHead(200, { 'content-type': type[f.split('.').pop()], 'content-security-policy': csp }); s.end(fs.readFileSync(f)); });
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const b = await chromium.launch(), c = await b.newContext({ ...devices['iPhone 13'] }), p = await c.newPage(), errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(() => {
    const cv = document.createElement('canvas'); cv.width = 1206; cv.height = 2622; const g = cv.getContext('2d'); let pic = null, away = false, skew = 0; const now = Date.now.bind(Date); Date.now = () => now() + skew;
    setInterval(() => { g.fillStyle = '#111'; g.fillRect(0, 0, 1206, 2622); if (pic) g.drawImage(pic, 0, 0, 1206, 2622); }, 60);
    Object.defineProperty(document, 'hidden', { get: () => away });
    window.put = async n => { if (n) { const i = new Image(); i.src = `/shot/${n}.png`; await i.decode(); pic = i; } else pic = null; };
    window.go = (v, s = 0) => { skew += s * 1000; away = v; document.dispatchEvent(new Event('visibilitychange')); };
    navigator.mediaDevices.getDisplayMedia = async () => cv.captureStream(15);
  });
  const has = async (id, re, name, ms = 15000) => { const q = p.waitForFunction(([i, r]) => new RegExp(r).test(document.getElementById(i).textContent), [id, re], { timeout: ms }); ok(await q.then(() => 1, () => 0), name, await p.textContent('#' + id) + ' | ' + await p.textContent('#log')); };
  await p.goto(`http://127.0.0.1:${srv.address().port}/`); await has('sub', '^ready$', 'loads'); ok(!await p.isChecked('#music'), 'stays awake by default');
  await p.click('#go'); await has('sub', 'open your puzzle', 'says what to do while nothing is open');
  await p.evaluate(() => { go(true); return put('site'); }); await has('move', '^Nf7#$', 'reads the puzzle on a website');
  await p.evaluate(() => put('covered')); await has('sub', 'move this window off the board', 'says when it is over the board');
  await p.evaluate(() => put('app')); await has('move', '^Nf7#$', 'reads the puzzle in an app');
  await p.waitForTimeout(4500); await p.evaluate(() => go(false)); await has('log', 'last away \\d+ s awake', 'knows it stayed awake'); ok(!await p.textContent('#note'), 'no false alarm');
  await p.check('#music'); await p.evaluate(() => go(true)); await p.evaluate(() => go(false, 30)); await has('note', 'froze', 'notices being frozen'); ok(!await p.isChecked('#music'), 'turns music mode off by itself');
  await p.reload(); ok(!await p.isChecked('#music'), 'remembers that'); await p.check('#music'); await p.reload(); ok(await p.isChecked('#music'), 'and remembers a yes');
  const w = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); ok(w[0] <= w[1], 'fits a phone', w.join()); await p.evaluate(() => { document.getElementById('note').textContent = 'your phone froze this page while you were away, so "let my music play" is off now. go back to your puzzle.'; }); await p.screenshot({ path: path.join(__dirname, '..', 'build', 'web.png') });
  await has('sub', '^ready$', 'loads again'); await p.setInputFiles('#pic', tmp + '/site.png'); await has('move', '^Nf7#$', 'reads a screenshot'); ok(!errs.length, 'no errors', errs.join());
  await b.close(); srv.close(); console.log('failed:', bad); process.exit(bad ? 1 : 0);
})();
