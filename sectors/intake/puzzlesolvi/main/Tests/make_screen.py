"""draws pages like chess.com's with its real pieces, for the test on windows: build/screen.png, and build/sit/*.png, one sitting of puzzles and games."""
import os
from PIL import Image, ImageDraw, ImageFont
import fetch_pieces
h = os.path.dirname(os.path.abspath(__file__)); sets = fetch_pieces.fetch(); font = lambda s: ImageFont.load_default(s)
def page(out, fen, say, set='neo', white=True, last=(), X=40, Y=30, s=70):
    im = Image.new('RGB', (1024, 768), '#302e2b'); d = ImageDraw.Draw(im); art = sets[set]
    rows = [''.join('.' * int(c) if c.isdigit() else c for c in r) for r in fen.split('/')]
    for r in range(8):
        for c in range(8):
            R, C = (r, c) if white else (7 - r, 7 - c); p = rows[R][C]; x, y = X + c * s, Y + r * s; k = (r + c) & 1; n = 'abcdefgh'[C] + str(8 - R)
            d.rectangle((x, y, x + s - 1, y + s - 1), fill=(['#f5f682', '#b9ca43'] if n in last else ['#ebecd0', '#739552'])[k])
            t = ['#739552', '#ebecd0'][k]
            if c == 0: d.text((x + 4, y + 1), str(8 - R), font=font(14), fill=t)
            if r == 7: d.text((x + s - 12, y + s - 19), 'abcdefgh'[C], font=font(14), fill=t)
            if p != '.': q = Image.open(art[('w' if p.isupper() else 'b') + p.lower()]).convert('RGBA').resize((s, s), Image.LANCZOS); im.paste(q, (x, y), q)
    a = X + 8 * s + 20; d.rectangle((a, 30, 1003, 589), fill='#262421'); d.text((a + 150, 42), 'Puzzles', font=font(20), fill='white')
    d.rounded_rectangle((a + 90, 100, 988, 176), 10, fill='white'); d.text((a + 104, 112), say, font=font(18), fill='#312e2b', spacing=8)
    d.text((a + 16, 208), 'Rating 1532', font=font(15), fill='#bbbbbb'); d.rounded_rectangle((a + 16, 256, 988, 302), 8, fill='#81b64c'); d.text((a + 170, 268), 'Hint', font=font(17), fill='white')
    os.makedirs(os.path.dirname(out), exist_ok=True); im.save(out)
b = f'{h}/../build'; page(f'{b}/screen.png', '4kb1r/p2n1ppp/4q3/4p1B1/4P3/1Q6/PPP2PPP/2KR4', 'White to Move. Find the\ncheckmate in 2!')
sit = [('4kb1r/p2n1ppp/4q3/4p1B1/4P3/1Q6/PPP2PPP/2KR4', 'White to Move. Find the\ncheckmate in 2!', {}),
       ('6k1/5ppp/8/8/8/1r6/5PPP/6K1', 'Black to Move', dict(white=False, last=('g2', 'g1'))),
       ('r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R', 'Black to Move', dict(white=False, last=('f1', 'c4'))),
       None,
       ('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR', 'Play the bot', dict(set='game_room', X=50, s=64)),
       ('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR', 'Play the bot', dict(set='game_room', X=50, s=64, last=('e7', 'e5'))),
       ('r4rk1/1pp2ppp/p1np1n2/2b1p1q1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1', 'White to Move', dict(last=('d8', 'g5')))]
for i, j in enumerate(sit):
    if j: page(f'{b}/sit/{i}.png', j[0], j[1], **j[2])
    else: Image.new('RGB', (1024, 768), '#ffffff').save(f'{b}/sit/{i}.png')
open(f'{b}/sit/want.txt', 'w').write('\n'.join(j[0] if j else '-' for j in sit))
