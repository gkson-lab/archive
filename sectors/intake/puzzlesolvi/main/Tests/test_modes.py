"""move types and puzzle text."""
import json, os, subprocess, sys, tempfile, time
from concurrent.futures import ThreadPoolExecutor
from PIL import Image
here = os.path.dirname(os.path.abspath(__file__)); tmp = tempfile.mkdtemp()
P = {'opera': ('4kb1r/p2n1ppp/4q3/4p1B1/4P3/1Q6/PPP2PPP/2KR4 w', 'w'), 'open': ('r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b', 'b'),
     'mid': ('r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w', 'w'), 'back': ('6k1/5ppp/8/8/8/1r6/5PPP/6K1 b', 'b'),
     'trap': ('r1bqkb1r/pppn1ppp/4pn2/3P2B1/3P4/2N5/PP2PPPP/R2QKBNR b', 'b'),
     # kings and a rook only: just the printed numbers and the text say which way round it is
     'odd': ('8/8/8/8/8/k7/7r/K7 b', 'b')}
jobs = [dict(fen=f, bottom=b, theme='brown', out=f'{tmp}/{n}.png') for n, (f, b) in P.items()]
subprocess.run(['node', f'{here}/render.cjs'], input=json.dumps(jobs).encode(), check=True)
for n in P: open(f'{tmp}/{n}.raw', 'wb').write(Image.open(f'{tmp}/{n}.png').convert('RGBA').resize((590, 1283), Image.BILINEAR).tobytes())
def ask(pos, mode, text=None, ms=500):
    t = time.time(); see = f'590 1283 {tmp}/{pos}.raw\n' * 2; i = f'mode {mode}\n' + (f'puzzle {text}\n' if text is not None else '') + see + f'analyze {ms}\n'
    o = [json.loads(x) for x in subprocess.run([f'{here}/../build/cli', ''], input=i, text=True, capture_output=True).stdout.splitlines()]
    r = o[-1]; r['goal'] = o[0] if text is not None else None; r['got'] = r['lines'][r['pick']] if r['lines'] else {}; r['took'] = time.time() - t; return r
cases = [
    ('best', 'opera', 'best 0', None, lambda r: r['got']['san'] == 'Qb8+' and r['pv'] == 'Qb8+ Nxb8 Rd8#'),
    ('brilliant', 'opera', 'brilliant 0', None, lambda r: r['got']['grade'] == 'brilliant' and r['exact']),
    ('blunder', 'mid', 'blunder 0', None, lambda r: r['got']['grade'] == 'blunder' and r['exact']),
    ('mistake', 'open', 'mistake 0', None, lambda r: r['got']['grade'] == 'mistake' and r['exact']),
    ('good is exact or says so', 'mid', 'good 0', None, lambda r: r['exact'] == (r['got']['grade'] == 'good') and r['got']['grade'] not in ('blunder', 'mistake')),
    ('no brilliant here, says so', 'mid', 'brilliant 0', None, lambda r: not r['exact'] and r['got']['grade'] in ('great', 'tricky', 'best')),
    ('tricky is exact or says so', 'open', 'tricky 0', None, lambda r: r['exact'] == (r['got']['grade'] == 'tricky')),
    ('the elephant trap is tricky', 'trap', 'tricky 0', None, lambda r: r['exact'] and r['got']['san'] == 'exd5'),
    ('coach: mate in 2', 'opera', 'best 1', 'Coach|White to Move|Find the checkmate|in 2 moves!', lambda r: r['goal']['side'] == 'white' and r['got']['san'] == 'Qb8+'),
    ('mate in two, split lines', 'opera', 'best 1', 'Hi! There is a mate in|two here.', lambda r: r['goal']['goal'] == 'mate in 2' and r['goal']['quote'] == 'Hi! There is a mate in two here.'),
    ('lichess wording', 'back', 'best 1', 'Your turn|Find the best move for black.', lambda r: r['goal']['side'] == 'black' and r['got']['san'] == 'Rb1#'),
    ('material and hint', 'opera', 'best 1', 'Win the queen. Use your rook to start.', lambda r: r['goal']['goal'] == 'win the queen' and r['goal']['hint'] == 'R' and r['got']['san'] == 'Qb8+'),
    ('text turns the board round', 'odd', 'best 1', 'Black to move', lambda r: ' b ' in r['fen'] and not r['whiteBottom'] if 'whiteBottom' in r else ' b ' in r['fen'] and r['mine']),
    ('nothing useful', 'opera', 'best 1', 'Play|Puzzles|Learn|Next|1532', lambda r: r['goal']['side'] == r['goal']['goal'] == r['goal']['quote'] == '' and r['got']['san'] == 'Qb8+'),
]
with ThreadPoolExecutor(2) as ex: res = list(ex.map(lambda c: ask(c[1], c[2], c[3]), cases))
bad = 0
for c, r in zip(cases, res):
    ok = c[4](r); bad += not ok
    if not ok or '-v' in sys.argv: print('ok  ' if ok else 'FAIL', c[0], r['got'], 'exact', r['exact'], '|', r['pv'], '|', r['goal'], r['fen'] if not ok else '', f"{r['took']:.1f}s")
print('failed:', bad); sys.exit(bool(bad))
