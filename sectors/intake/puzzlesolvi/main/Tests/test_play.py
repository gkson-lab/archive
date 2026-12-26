"""a game as it really looks on screen: pieces picked up and hovering, rings and dots on squares, badges, popups. none of it may change what the app believes."""
import json, os, subprocess, sys, tempfile, random
import chess
from PIL import Image, ImageDraw
import fetch_pieces
h = os.path.dirname(os.path.abspath(__file__)); cli = f'{h}/../build/cli'; tmp = tempfile.mkdtemp(); S = 96; art = {}
for n, d in fetch_pieces.fetch().items():
    if n == 'neo': art = {k: Image.open(f).convert('RGBA').resize((S, S), Image.LANCZOS) for k, f in d.items()}
DIGITS = {k: None for k in '12345678'}
def draw(b, bottom, last=None, lift=None, at=None, dots=(), rings=(), badge=None, popup=False, coords=True):
    """b: the board. lift: a square whose piece is in the hand, drawn at `at` (pixels)."""
    im = Image.new('RGB', (1400, 900), '#302e2b'); d = ImageDraw.Draw(im); X, Y = 100, 60
    pos = lambda s: ((chess.square_file(s) if bottom else 7 - chess.square_file(s)) * S + X, (7 - chess.square_rank(s) if bottom else chess.square_rank(s)) * S + Y)
    for s in chess.SQUARES:
        x, y = pos(s); dark = (chess.square_file(s) + chess.square_rank(s)) % 2 == 0; c = '#739552' if dark else '#ebecd0'
        if last and s in (last.from_square, last.to_square): c = '#b9ca43' if dark else '#f5f682'
        d.rectangle((x, y, x + S - 1, y + S - 1), fill=c); t = '#ebecd0' if dark else '#739552'
        from PIL import ImageFont; f = ImageFont.load_default(18)
        if coords and x == X: d.text((x + 5, y + 2), str(chess.square_rank(s) + 1), font=f, fill=t)
        if coords and y == Y + 7 * S: d.text((x + S - 16, y + S - 24), 'abcdefgh'[chess.square_file(s)], font=f, fill=t)
    for s, p in b.piece_map().items():
        if s != lift: q = art[('w' if p.color else 'b') + p.symbol().lower()]; im.paste(q, pos(s), q)
    over = Image.new('RGBA', im.size); o = ImageDraw.Draw(over)
    for s in dots: x, y = pos(s); o.ellipse((x + S * .34, y + S * .34, x + S * .66, y + S * .66), fill=(0, 0, 0, 36))
    for s in rings: x, y = pos(s); o.ellipse((x, y, x + S - 1, y + S - 1), outline=(0, 0, 0, 36), width=8)
    if badge is not None: x, y = pos(badge); o.ellipse((x + S * .72, y - S * .14, x + S * 1.12, y + S * .26), fill='#81b64c')
    if popup: o.rounded_rectangle((X + 2 * S, Y + 2 * S, X + 6 * S, Y + 6 * S), 12, fill='white')
    im.paste(over, (0, 0), over)
    if lift is not None: p = b.piece_at(lift); q = art[('w' if p.color else 'b') + p.symbol().lower()]; im.paste(q, (int(at[0] + X - S / 2), int(at[1] + Y - S / 2)), q)
    f = f'{tmp}/{random.random()}.raw'; open(f, 'wb').write(im.convert('RGBA').tobytes()); return f
class Core:
    def __init__(s): s.p = subprocess.Popen([cli, ''], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True); s.tell('desktop')
    def tell(s, l): s.p.stdin.write(l + '\n'); s.p.stdin.flush()
    def see(s, f, n=3):
        for _ in range(n): s.tell(f'1400 900 {f}'); r = json.loads(s.p.stdout.readline())
        os.remove(f); return r
def center(sq, bottom): return ((chess.square_file(sq) if bottom else 7 - chess.square_file(sq)) + .5) * S, ((7 - chess.square_rank(sq) if bottom else chess.square_rank(sq)) + .5) * S
if __name__ == '__main__':
    random.seed(3); bad = {}; total = {}
    def check(kind, ok, info=''):
        total[kind] = total.get(kind, 0) + 1
        if not ok:
            bad[kind] = bad.get(kind, 0) + 1
            if '-v' in sys.argv: print('FAIL', kind, info)
    key = lambda f: f.split(' ')[:2]
    for g in range(4):
        me = g % 2 == 0; b = chess.Board(); c = Core(); last = None
        for _ in range([0, 24, 60, 100][g]):                  # the app may be opened in the middle of a game
            if b.is_game_over(): break
            last = random.choice(list(b.legal_moves)); b.push(last)
        if b.turn != me and not b.is_game_over(): last = random.choice(list(b.legal_moves)); b.push(last)
        r = c.see(draw(b, me, last)); check('opened mid game', key(r['fen']) == key(b.fen()) , (r['fen'], b.fen()))
        for ply in range(24):
            if b.is_game_over(): break
            legal = list(b.legal_moves); m = random.choice(legal); same = key(b.fen())
            if b.turn == me:
                mine = [x for x in legal if x.from_square == m.from_square]; to = [x.to_square for x in mine]; rings = [t for t in to if b.piece_at(t)]; dots = [t for t in to if not b.piece_at(t)]
                r = c.see(draw(b, me, last, dots=dots, rings=rings)); check('piece selected', key(r['fen']) == same, (r['status'], r['fen'], b.fen()))
                # picked up, held between squares, then hovering over a square it doesn't go to
                x, y = center(m.from_square, me); r = c.see(draw(b, me, last, m.from_square, (x + S * .5, y - S * .45), dots, rings), 4); check('piece in the hand', key(r['fen']) == same, (r['status'], r['fen'], b.fen()))
                o = random.choice(to); c.see(draw(b, me, last, m.from_square, center(o, me), dots, rings), 4)
                r = c.see(draw(b, me, last)); check('put back', key(r['fen']) == same, (r['status'], r['fen'], b.fen()))
                c.see(draw(b, me, last, m.from_square, center(o, me), dots, rings), 4)
            b.push(m); last = m
            r = c.see(draw(b, me, last, badge=m.to_square if ply % 5 == 4 else None)); check('move played', key(r['fen']) == key(b.fen()), (r['status'], r['fen'], b.fen()))
            if ply % 8 == 5: r = c.see(draw(b, me, last, popup=True), 4); check('popup over the board', key(r['fen']) == key(b.fen()), (r['status'], r['fen'], b.fen())); 
        c.p.stdin.close()
    # which way round the board is, when only the printed numbers can say
    for f, me in [('8/8/4k3/8/8/3KP3/8/8 w - - 0 1', True), ('8/8/4k3/8/8/3KP3/8/8 b - - 0 1', False), ('8/1P3k2/8/8/8/8/2K3p1/8 b - - 0 1', False), ('8/1P3k2/8/8/8/8/2K3p1/8 w - - 0 1', True), ('4k3/8/8/8/3Q4/8/8/4K3 b - - 0 1', False)]:
        b = chess.Board(f); c = Core(); r = c.see(draw(b, me)); check('right way round', key(r['fen'])[0] == key(f)[0], (r['fen'], f)); c.p.stdin.close()
    for k in total: print(f'{k:22} {total[k] - bad.get(k, 0)}/{total[k]}')
    sys.exit(bool(bad))
