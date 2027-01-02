"""bigger monitors, odd window places, and what chess.com draws on top: arrows, hover border, hint square, other boards on the page."""
import os, sys, json, random, subprocess, tempfile
from concurrent.futures import ThreadPoolExecutor
from PIL import Image, ImageDraw
import chess
import test_screens as T
random.seed(int(os.environ.get('SEED', 4))); per = int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else 40
SCREENS = [(1920, 1080), (2560, 1440), (3440, 1440), (3840, 2160)]
def draw(i):
    w, h = SCREENS[i % 4]; kind = ['plain', 'arrow', 'hover', 'hint', 'mini'][i // 4 % 5]; r = random.Random(i); b = chess.Board(); last = None
    while True:
        b.reset(); last = None
        for _ in range(r.choice([0, 6, 20, 40, 70])):
            if b.is_game_over(): break
            last = r.choice(list(b.legal_moves)); b.push(last)
        if not b.is_game_over(): break
    im = Image.new('RGB', (w, h), '#302e2b'); d = ImageDraw.Draw(im, 'RGBA'); art = T.sets[r.choice(['neo', 'neo', 'neo', 'game_room', 'wood', 'glass'])]
    def board(X, Y, s, bd, flip, last=None):
        for y in range(8):
            for x in range(8):
                q = chess.square(7 - x if flip else x, y if flip else 7 - y); k = (x + y) & 1; on = last and q in (last.from_square, last.to_square)
                d.rectangle((X + x * s, Y + y * s, X + x * s + s - 1, Y + y * s + s - 1), fill=(['#f5f682', '#b9ca43'] if on else ['#ebecd0', '#739552'])[k])
                p = bd.piece_at(q)
                if p: a = Image.open(art[('w' if p.color else 'b') + p.symbol().lower()]).convert('RGBA').resize((s, s), Image.LANCZOS); im.paste(a, (X + x * s, Y + y * s), a)
    s = int(h * r.uniform(.6, .86) / 8); X, Y = int(w * r.uniform(.05, .3)), int(h * .06); me = b.turn; board(X, Y, s, b, not me, last)
    at = lambda q: (X + (chess.square_file(q) if me else 7 - chess.square_file(q)) * s, Y + (7 - chess.square_rank(q) if me else chess.square_rank(q)) * s)
    m = r.choice(list(b.legal_moves))
    if kind == 'arrow': (x0, y0), (x1, y1) = at(m.from_square), at(m.to_square); d.line((x0 + s / 2, y0 + s / 2, x1 + s / 2, y1 + s / 2), fill=(255, 170, 0, 200), width=int(s * .2))
    if kind == 'hover': x, y = at(m.to_square); d.rectangle((x, y, x + s - 1, y + s - 1), outline=(255, 255, 255, 166), width=max(3, s // 20))
    if kind == 'hint': x, y = at(m.from_square); d.rectangle((x, y, x + s - 1, y + s - 1), fill=(235, 97, 80, 90))
    if kind == 'mini': board(X + 8 * s + 60, Y + 40, max(24, s // 3), chess.Board(), False)
    f = f'{T.tmp}/b{i}.raw'; open(f, 'wb').write(im.convert('RGBA').tobytes()); o = subprocess.run([T.cli, ''], input='desktop\n' + f'{w} {h} {f}\n' * 4, text=True, capture_output=True).stdout.splitlines(); os.remove(f)
    a = json.loads(o[-1]); ok = a['fen'].split(' ')[0] == b.fen().split(' ')[0]
    if not ok and '-v' in sys.argv: print(i, w, kind, a['status'], a.get('board'), 'want', X, Y, s * 8, 'unknown', a['unknown'], a['fen'], 'want', b.fen())
    return kind, w, ok
if __name__ == '__main__':
    with ThreadPoolExecutor(4) as ex: res = list(ex.map(draw, range(per)))
    for key in (0, 1): print({k: f"{sum(r[2] for r in res if r[key] == k)}/{sum(r[key] == k for r in res)}" for k in dict.fromkeys(r[key] for r in res)})
    n = sum(r[2] for r in res); print(f'{n}/{per} read'); sys.exit(n < per * .95)
