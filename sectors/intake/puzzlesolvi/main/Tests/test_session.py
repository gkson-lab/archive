"""one long sitting: puzzle after puzzle and game after game in the same run, on a page like chess.com's in a real browser. each new board must be read within a few looks, whatever came before."""
import json, os, random, subprocess, sys, tempfile, time
import chess
from PIL import Image
import fetch_pieces
h = os.path.dirname(os.path.abspath(__file__)); cli = f'{h}/../build/cli'; tmp = tempfile.mkdtemp(); random.seed(int(os.environ.get('SEED', 2)))
sets = fetch_pieces.fetch(); per = int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else 14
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
jobs = []
def board(run, k, theme, dpr, size, x, y, b, last, me, extras):
    legal = list(b.legal_moves); dots = []
    if 'pick' in extras and legal: f = random.choice(legal).from_square; dots = [chess.square_name(m.to_square) for m in legal if m.from_square == f]
    name = lambda s: chess.square_name(s); colors = {'green': ['#ebecd0', '#739552'], 'wood': ['#ddb88c', '#a66d4f'], 'blue': ['#ececd7', '#4d6d92']}[random.choice(['green', 'green', 'wood', 'blue']) if k == 0 else run['c']]
    run['c'] = next(n for n, v in {'green': '#739552', 'wood': '#a66d4f', 'blue': '#4d6d92'}.items() if v == colors[1])
    jobs.append(dict(run=run['n'], fen=b.fen(), flip=not me, art=sets[theme], dpr=dpr, size=size, x=x, y=y, colors=colors, round=random.choice([0, 4, 8]), last=[name(last.from_square), name(last.to_square)] if last else [], dots=dots,
        red=[name(random.choice(chess.SQUARES))] if 'red' in extras else [], badge=name(last.to_square) if 'badge' in extras and last else None, say='White to Move' if b.turn else 'Black to Move', out=f'{tmp}/{len(jobs)}.png'))
for n in range(4):
    run = dict(n=n); theme = ['neo', 'neo', 'game_room', 'wood'][n]; dpr = [1, 1.25, 1.5, 1][n]; H = 1080 / dpr; size = [856, 760, 600, 640][n] ; x, y = 190, 50; k = 0
    while k < per:
        b = chess.Board(); last = None
        for _ in range(random.choice([0, 1, 7, 20, 35, 50, 80])):
            if b.is_game_over(): break
            last = random.choice(list(b.legal_moves)); b.push(last)
        if b.is_game_over(): continue
        board(run, k, theme, dpr, size, x, y, b, last, b.turn if last else True, random.choice([[], [], ['pick'], ['badge'], ['red'], ['pick', 'badge']])); k += 1
subprocess.run(['node', '-e', JS], input=json.dumps(jobs).encode(), check=True, env={**os.environ})
bad = 0; slow = 0
for n in range(4):
    p = subprocess.Popen([cli, ''], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True); p.stdin.write('desktop\n')
    for j in [j for j in jobs if j['run'] == n]:
        im = Image.open(j['out']).convert('RGBA').crop((0, 0, 1920, 1080)); f = j['out'] + '.raw'; open(f, 'wb').write(im.tobytes()); r = {}; looks = 0; t = time.time()
        while looks < 12:
            p.stdin.write(f'1920 1080 {f}\n'); p.stdin.flush(); r = json.loads(p.stdout.readline()); looks += 1
            if r['fen'].split(' ')[:2] == j['fen'].split(' ')[:2] and r['status'] in ('new', 'same'): break
        else:
            bad += 1; print('FAIL', n, r, 'want', j['fen'], {k: j[k] for k in ('dots', 'red', 'badge', 'last')})
            if '-k' in sys.argv: im.convert('RGB').save(f'{h}/../build/fail{bad}.png')
        slow = max(slow, time.time() - t); os.remove(f)
    p.stdin.close()
print(f'{len(jobs) - bad}/{len(jobs)} boards read, slowest {slow:.1f}s'); sys.exit(bool(bad))
