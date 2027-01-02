"""the same page on other people's screens: night light, hdr, dim or washed out colours, odd zoom, blurry scaling, textured boards, every known piece set. counts what is read, misread and given up on."""
import json, os, random, subprocess, sys, tempfile, time
import chess
from PIL import Image
import fetch_pieces
h = os.path.dirname(os.path.abspath(__file__)); cli = f'{h}/../build/cli'; tmp = tempfile.mkdtemp(); random.seed(int(os.environ.get('SEED', 2)))
sets = fetch_pieces.fetch(); per = int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else 60
JS = r'''
const { chromium } = require('playwright'), fs = require('fs');
const uri = f => `data:image/${f.endsWith('svg') ? 'svg+xml' : 'png'};base64,` + fs.readFileSync(f).toString('base64'), memo = {};
const page = j => { const s = j.size / 8, [l, d] = j.colors; let sq = '', pc = '', no = '';
  const rows = j.fen.split(' ')[0].split('/').map(r => r.replace(/\d/g, n => '.'.repeat(n)));
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) { const R = j.flip ? 7 - r : r, C = j.flip ? 7 - c : c, n = 'abcdefgh'[C] + (8 - R), k = (r + c) & 1, p = rows[R][C], at = `position:absolute;left:${c * 12.5}%;top:${r * 12.5}%;width:12.5%;height:12.5%;`;
    sq += `<i style="${at}background:${k ? d : l}"></i>`;
    if (j.last.includes(n)) sq += `<i style="${at}background:rgb(255,255,51);opacity:.5"></i>`;
    if (j.red.includes(n)) sq += `<i style="${at}background:rgb(235,97,80);opacity:.8"></i>`;
    if (c === 0) no += `<b style="position:absolute;left:.75%;top:${r * 12.5 + .4}%;font:600 ${j.size * .028}px sans-serif;color:${k ? l : d}">${8 - R}</b>`;
    if (r === 7) no += `<b style="position:absolute;left:${c * 12.5 + 10}%;bottom:.4%;font:600 ${j.size * .028}px sans-serif;color:${k ? l : d}">${'abcdefgh'[C]}</b>`;
    if (p !== '.') { const f = j.art[(p === p.toUpperCase() ? 'w' : 'b') + p.toLowerCase()]; pc += `<i style="${at}background:url(${memo[f] = memo[f] || uri(f)}) 0 0/100% 100%"></i>`; }
    if (j.dots.includes(n)) pc += `<i style="${at}box-sizing:border-box;${p === '.' ? 'padding:4.2%;background-clip:content-box;background-color:rgba(0,0,0,.14);border-radius:50%' : `border:${j.size * .011}px solid rgba(0,0,0,.14);border-radius:50%`}"></i>`;
    if (j.badge === n) pc += `<i style="position:absolute;left:${c * 12.5 + 9}%;top:${r * 12.5 - 2}%;width:5%;height:5%;border-radius:50%;background:#81b64c"></i>`; }
  return `<body style="margin:0;background:#302e2b;font:15px sans-serif;color:#fff"><div style="position:absolute;left:0;top:0;width:144px;height:100%;background:#262421">chess<br>play<br>puzzles<br>learn</div>
  <div style="position:absolute;left:${j.x}px;top:${j.y - 40}px">opponent 1500</div><div style="position:absolute;left:${j.x - 26}px;top:${j.y}px;width:20px;height:${j.size}px;background:linear-gradient(#403d39 45%,#fff 45%)"></div>
  <div style="position:absolute;left:${j.x}px;top:${j.y}px;width:${j.size}px;height:${j.size}px;border-radius:${j.round}px;overflow:hidden">${sq}${no}${pc}</div>
  <div style="position:absolute;left:${j.x + j.size + 24}px;top:${j.y}px;width:360px;height:${j.size}px;background:#262421;padding:12px">${j.say}</div></body>`; };
(async () => { const jobs = JSON.parse(fs.readFileSync(0)), b = await chromium.launch();
  await Promise.all([0, 1, 2].map(async () => { for (let j; (j = jobs.shift());) { const c = await b.newContext({ viewport: { width: Math.round(1920 / j.dpr), height: Math.round(1080 / j.dpr) }, deviceScaleFactor: j.dpr }), p = await c.newPage(); await p.setContent(page(j)); await p.screenshot({ path: j.out }); await c.close(); } })); await b.close(); })();
'''

from concurrent.futures import ThreadPoolExecutor
import numpy as np
from PIL import ImageFilter
import fetch_pieces as fp
COLORS = [['#ebecd0', '#739552'], ['#ddb88c', '#a66d4f'], ['#ececd7', '#4d6d92'], ['#f0d9b5', '#b58863'], ['#dcdcdc', '#ababab'], ['#e9edf8', '#b2bee6'], ['#c7c8c6', '#6c6e6b'], ['#f3f3f4', '#6b6cbf'], ['#fbd9e1', '#f27396'], ['#c5b9a4', '#8f7a5b'], ['#d8d9d8', '#a8a9a8'], ['#4b4847', '#2b2927'], ['#ffffff', '#fcd8dd'], ['#c4d8e4', '#789ab2'], ['#eae9d2', '#4b7399'], ['#e6e6e6', '#d0733e']]
def light(im, kind, r):
    a = np.asarray(im.convert('RGB')).astype(np.float32) / 255
    if kind == 'night': a = a * [1, .82, .6]
    if kind == 'night strong': a = a * [1, .66, .32]
    if kind == 'dim': a = a * .55
    if kind == 'washed': a = a * .6 + .3
    if kind == 'hdr': a = np.clip(a ** 1.5 * .8, 0, 1)
    if kind == 'hdr bright': a = np.clip(a ** .7 * 1.15, 0, 1)
    if kind == 'grey': a = np.repeat(a.mean(2, keepdims=True), 3, 2)
    if kind in ('wood grain', 'rough'): g = np.asarray(Image.fromarray((np.random.RandomState(r).rand(68, 240) * 255).astype(np.uint8)).resize((im.width, im.height), Image.BICUBIC)).astype(np.float32) / 255; a = np.clip(a * (1 + (.05 if kind == 'wood grain' else .14) * (2 * g[..., None] - 1)), 0, 1)
    im = Image.fromarray((a * 255).astype(np.uint8))
    return im.filter(ImageFilter.GaussianBlur(1.1)) if kind == 'blurry' else im
KINDS = ['plain', 'night', 'night strong', 'dim', 'washed', 'hdr', 'hdr bright', 'grey', 'wood grain', 'blurry', 'rough']
if __name__ == '__main__':
    jobs = []; names = list(fp.KNOWN) + ['neo'] * 8; nm = chess.square_name
    while len(jobs) < per:
        b = chess.Board(); last = None; n = len(jobs)
        for _ in range(random.choice([7, 20, 35, 50, 80])):
            if b.is_game_over(): break
            last = random.choice(list(b.legal_moves)); b.push(last)
        if b.is_game_over(): continue
        dpr = random.choice([1, 1, 1.1, 1.25, 1.5, 1.75, 2]); most = min(1080 / dpr - 60, 1920 / dpr - 190 - 60); size = round(random.uniform(.45, 1) * most / 8) * 8 + random.choice([0, 0, 3])
        jobs.append(dict(kind=KINDS[n % len(KINDS)], name=random.choice(names), fen=b.fen(), flip=not b.turn, dpr=dpr, size=size, x=190, y=50, colors=random.choice(COLORS[:3] + COLORS), round=random.choice([0, 4]), last=[nm(last.from_square), nm(last.to_square)], dots=[], red=[], badge=None, say='', out=f'{tmp}/{n}.png'))
        jobs[-1]['art'] = sets[jobs[-1]['name']]
    subprocess.run(['node', '-e', JS], input=json.dumps(jobs).encode(), check=True)
    def one(i):
        j = jobs[i]; im = light(Image.open(j['out']).crop((0, 0, 1920, 1080)), j['kind'], i).convert('RGBA'); f = j['out'] + '.raw'; open(f, 'wb').write(im.tobytes())
        o = subprocess.run([cli, ''], input='desktop\n' + f'1920 1080 {f}\n' * 3, text=True, capture_output=True).stdout.splitlines(); os.remove(f); a = json.loads(o[1]); want = j['fen'].split(' ')[0]
        if '-k' in sys.argv: im.convert('RGB').save(f'{h}/../build/s{i}.png')
        return ('ok' if a['fen'].split(' ')[0] == want else 'misread' if a['fen'] else a['status']), a
    with ThreadPoolExecutor(4) as ex: res = list(ex.map(one, range(len(jobs))))
    good = 0; by = {}
    for i, (j, (v, a)) in enumerate(zip(jobs, res)):
        good += v == 'ok'; t = by.setdefault(j['kind'], {}); t[v] = t.get(v, 0) + 1
        if v != 'ok' and '-v' in sys.argv: print(i, v, j['kind'], j['name'], j['colors'], 'zoom', j['dpr'], 'size', j['size'] * j['dpr'], a.get('board'), 'unknown', a['unknown'], a['fen'].split(' ')[0], 'want', j['fen'].split(' ')[0])
    for k in by: print(f'{k:14}', by[k])
    wrong = sum(v == 'misread' for v, _ in res); print(f'{good}/{len(jobs)} read, {wrong} made up'); sys.exit(wrong > 0 or good < len(jobs) * .75)
