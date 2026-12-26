"""puzzles never show an opening position, so the pieces must be read cold. known sets on desktop screens, and sets it has never met."""
import json, os, random, subprocess, sys, tempfile, time
from concurrent.futures import ThreadPoolExecutor
import chess
from PIL import Image
import fetch_pieces
h = os.path.dirname(os.path.abspath(__file__)); cli = f'{h}/../build/cli'; tmp = tempfile.mkdtemp(); random.seed(5); jobs = []; sets = fetch_pieces.fetch(); sets['glyph'] = None
known = list(fetch_pieces.KNOWN); per = int(sys.argv[1]) if len(sys.argv) > 1 else 5
for n, a in sets.items():
    for k in range(per):
        b = chess.Board(); last = []
        for _ in range(random.randint(16, 90)):
            if b.is_game_over(): break
            m = random.choice(list(b.legal_moves)); b.push(m); last = [chess.square_name(m.from_square), chess.square_name(m.to_square)]
        jobs.append(dict(name=n, fen=b.fen(), bottom='wb'[k % 2], theme=['green', 'brown', 'blue'][k % 3], last=last, out=f'{tmp}/{n}{k}.png', **({'art': a} if a else {'set': 'glyph'})))
subprocess.run(['node', f'{h}/render.cjs'], input=json.dumps(jobs).encode(), check=True)
crop = {'brown': (0, 510, 1206, 1716), 'green': (0, 630, 1206, 1836), 'blue': (30, 720, 1176, 1866)}
def one(i):
    j = jobs[i]; s = [520, 760, 904, 1180, 420][i % 5]; W, H = 1920, 1200; im = Image.new('RGB', (W, H), '#302e2b'); im.paste(Image.open(j['out']).convert('RGB').crop(crop[j['theme']]).resize((s, s), Image.LANCZOS), (233, 11))
    f = f"{tmp}/{i}.raw"; open(f, 'wb').write(im.convert('RGBA').tobytes()); t = time.time()
    r = subprocess.run([cli, ''], input=f'desktop\n{W} {H} {f}\n{W} {H} {f}\n', text=True, capture_output=True); a = json.loads(r.stdout.splitlines()[1]); os.remove(f)
    got, want = a['fen'].split(' ')[0], j['fen'].split(' ')[0]; ok = got in (want, want[::-1])      # which way up is another test's business
    return ok, f"{j['name']} {j['theme']} {s}: {a['status']} {got} want {want}", time.time() - t
with ThreadPoolExecutor(3) as ex: res = list(ex.map(one, range(len(jobs))))
bad = 0
for n in sets:
    r = [x for x, j in zip(res, jobs) if j['name'] == n]; good = sum(x[0] for x in r); bad += n in known and good < len(r); print(f"{'known ' if n in known else 'unseen'} {n:18} {good}/{len(r)}")
if '-v' in sys.argv or bad: print('\n'.join(x[1] for x in res if not x[0]))
print(f'slowest {max(x[2] for x in res):.2f}s, known sets misread: {bad}'); sys.exit(bool(bad))
