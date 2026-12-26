"""boards of every size and place on desktop-sized screens, some half covered in window clutter."""
import json, os, random, subprocess, sys, tempfile, time
from concurrent.futures import ThreadPoolExecutor
import chess
from PIL import Image, ImageDraw
here = os.path.dirname(os.path.abspath(__file__)); cli = f'{here}/../build/cli'; tmp = tempfile.mkdtemp(); random.seed(9); jobs = []
for i in range(24):
    b = chess.Board(); last = []
    for _ in range(random.randint(4, 50)):
        if b.is_game_over(): break
        m = random.choice(list(b.legal_moves)); b.push(m); last = [chess.square_name(m.from_square), chess.square_name(m.to_square)]
    jobs.append(dict(fen=b.fen(), bottom='wb'[i % 2], theme=['brown', 'green', 'blue', 'grey'][i % 4], last=last, out=f'{tmp}/{i}.png'))
subprocess.run(['node', f'{here}/render.cjs'], input=json.dumps(jobs).encode(), check=True)
crop = {'brown': (0, 510, 1206, 1716), 'green': (0, 630, 1206, 1836), 'blue': (30, 720, 1176, 1866), 'grey': (72, 900, 1134, 1962)}
def one(i):
    j = jobs[i]; W, H = [(1920, 1080), (2560, 1440), (3840, 2160), (1366, 768)][i // 4 % 4]; r = random.Random(i)
    s = r.randint(int(H * .35), int(H * .92)); x, y = r.randint(0, W - s), r.randint(0, H - s)
    im = Image.new('RGB', (W, H), r.choice(['#ffffff', '#202124', '#312e2b', '#3a6ea5'])); d = ImageDraw.Draw(im)
    for k in range(60): a, c = r.randint(0, W), r.randint(0, H); d.rectangle((a, c, a + r.randint(5, 300), c + r.randint(5, 60)), fill=tuple(r.randint(0, 255) for _ in 'rgb'))
    im.paste(Image.open(j['out']).convert('RGB').crop(crop[j['theme']]).resize((s, s), Image.LANCZOS), (x, y))
    open(f'{tmp}/{i}.raw', 'wb').write(im.convert('RGBA').tobytes()); t = time.time()
    o = subprocess.run([cli, ''], input=f'desktop\n{W} {H} {tmp}/{i}.raw\n{W} {H} {tmp}/{i}.raw\n', text=True, capture_output=True).stdout.splitlines()
    a = json.loads(o[1]); return a['fen'].split(' ')[:2] == j['fen'].split(' ')[:2], f"{W}x{H} board {s} at {x},{y}: {a} want {j['fen']}", time.time() - t
with ThreadPoolExecutor(3) as ex: res = list(ex.map(one, range(len(jobs))))
for ok, info, _ in res:
    if not ok: print('FAIL', info)
print(f'{sum(r[0] for r in res)}/{len(res)} read, slowest {max(r[2] for r in res):.2f}s'); sys.exit(not all(r[0] for r in res))
