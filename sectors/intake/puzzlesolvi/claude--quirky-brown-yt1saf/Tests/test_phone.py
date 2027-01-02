"""iphone screens at full size, in an app and in a browser: every place the board can sit must be read, and a floating window over the board must never lead to made up pieces."""
import json, os, random, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
import chess
from PIL import Image
h = os.path.dirname(os.path.abspath(__file__)); cli = f'{h}/../build/cli'; tmp = tempfile.mkdtemp(); random.seed(int(os.environ.get('SEED', 7)))
places = {'app': {}, 'website': dict(bar=1, top=150), 'website with margins': dict(bar=1, top=180, left=8), 'score bar at the edge': dict(bar=1, top=180, left=16, right=0), 'score bar with a gap': dict(bar=1, top=180, left=22, right=6), 'low on the screen': dict(top=330)}
windows = {'no window': None, 'window on a corner': (230, 330, 170), 'window at the edge': (230, 360, 170), 'window across the middle': (20, 150, 360)}
jobs = []
for place, l in places.items():
    for window, p in windows.items():
        for theme in ('green', 'brown'):
            b = chess.Board(); last = None
            while last is None or b.is_game_over():
                b = chess.Board()
                for _ in range(random.randint(8, 60)):
                    if b.is_game_over(): break
                    last = random.choice(list(b.legal_moves)); b.push(last)
            j = dict(fen=b.fen(), bottom='w' if b.turn else 'b', theme=theme, last=[chess.square_name(last.from_square), chess.square_name(last.to_square)], name=f'{place}, {window}, {theme}', window=p, out=f'{tmp}/{len(jobs)}.png', **l)
            if p: j['pip'] = [p[0], j.get('top', {'green': 210, 'brown': 170}[theme]) + p[1], p[2]]
            jobs.append(j)
subprocess.run(['node', f'{h}/render.cjs'], input=json.dumps(jobs).encode(), check=True)
def look(a):
    j, (w, t) = a; f = f"{j['out']}{w}.raw"; open(f, 'wb').write(Image.open(j['out']).convert('RGBA').resize((w, t), Image.BILINEAR).tobytes())
    r = json.loads(subprocess.run([cli, ''], input=f'{w} {t} {f}\n' * 3, text=True, capture_output=True).stdout.splitlines()[1]); os.remove(f)
    right = r['fen'].split(' ')[0] == j['fen'].split(' ')[0]      # over the board: no position, or the right one where enough of each piece still shows
    return right or bool(j['window']) and not r['fen'], f"{j['name']} {w}", r
with ThreadPoolExecutor(3) as ex: res = list(ex.map(look, [(j, s) for j in jobs for s in ((1206, 2622), (590, 1283))]))
for ok, name, r in res:
    if not ok or '-v' in sys.argv: print('ok  ' if ok else 'FAIL', name, '' if ok else r)
print(f'{sum(ok for ok, _, _ in res)}/{len(res)} phone screens right'); sys.exit(not all(ok for ok, _, _ in res))
