"""renders fake phone screenshots, runs them through the real core and checks what it reads and says."""
import json, os, random, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
import chess
from PIL import Image
here = os.path.dirname(os.path.abspath(__file__)); cli = os.path.join(here, '..', 'build', 'cli')
tmp = tempfile.mkdtemp(); fails = 0
def check(name, ok, info=''):
    global fails; fails += not ok
    if not ok or '-v' in sys.argv: print('ok  ' if ok else 'FAIL', name, info if not ok else '')
def render(jobs):
    for i, j in enumerate(jobs): j['out'] = f'{tmp}/{id(jobs)}_{i}.png'
    subprocess.run(['node', f'{here}/render.cjs'], input=json.dumps(jobs).encode(), check=True)
    for j in jobs:  # what the phone sends: scaled down and squeezed through jpeg
        im = Image.open(j['out']).convert('RGB').resize((590, 1283), Image.BILINEAR); im.save(j['out'] + '.jpg', quality=70)
        j['raw'] = j['out'] + '.raw'; open(j['raw'], 'wb').write(Image.open(j['out'] + '.jpg').convert('RGBA').tobytes())
    return jobs
class Core:
    def __init__(s, sets=''): s.p = subprocess.Popen([cli, sets], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    def ask(s, l): s.p.stdin.write(l + '\n'); s.p.stdin.flush(); return json.loads(s.p.stdout.readline())
    def see(s, j): s.ask(f"590 1283 {j['raw']}"); return s.ask(f"590 1283 {j['raw']}")
random.seed(4)

# 1. random positions, every theme, both sides at the bottom
jobs = []
for t in ['brown', 'green', 'blue', 'grey']:
    for k in range(10):
        b = chess.Board(); last = []
        for _ in range(random.randint(6, 60)):
            if b.is_game_over(): break
            m = random.choice(list(b.legal_moves)); b.push(m); last = [chess.square_name(m.from_square), chess.square_name(m.to_square)]
        dots = [chess.square_name(m.to_square) for m in list(b.legal_moves)[:4] if not b.piece_at(m.to_square)]
        jobs.append(dict(fen=b.fen(), bottom='wb'[k % 2], theme=t, last=last if k % 3 else [], dots=dots if k % 2 else []))
render(jobs); placed = turned = lit = 0
def look(j):
    c = Core(); return c, c.see(j)
with ThreadPoolExecutor(4) as ex: seen = list(ex.map(look, jobs))
for j, (c, st) in zip(jobs, seen):
    r = c.ask('analyze 20'); got = r.get('fen', '').split(' '); want = j['fen'].split(' ')
    if got[0] != want[0]:
        # the side at the bottom is a guess in scrambled positions. one flip in the app must fix it
        c.p.stdin.write('flip\n'); got = c.ask('analyze 20').get('fen', '').split(' '); 
    else: placed += 1
    c.p.stdin.close()
    check(f"read {j['theme']} {j['bottom']}", got[0] == want[0], f'{st} {want}')
    if j['last'] and len(got) > 1 : lit += 1; turned += got[1] == want[1]
print(f'positions {len(jobs)}, right way up unaided {placed}, turn read from the highlight {turned}/{lit}')

# 2. an unseen piece set: says so if it isn't sure, learns it from one opening position, remembers it
b = chess.Board(); game = [dict(fen=b.fen(), bottom='b', theme='green', set='glyph')]
for m in 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Bg5 e6 f4 Be7 Qf3 Qc7 O-O-O Nbd7'.split():
    mv = b.push_san(m); game.append(dict(fen=b.fen(), bottom='b', theme='green', set='glyph', last=[chess.square_name(mv.from_square), chess.square_name(mv.to_square)]))
render(game); sets = f'{tmp}/sets.bin'
c = Core(f'{tmp}/none.bin'); r = c.see(game[9]); check('says when it does not know the pieces', r['status'] in ('unknown', 'moving') and not r['fen'], r)
c = Core(sets); r = c.ask(f"590 1283 {game[0]['raw']}"); check('learns from the opening position', r['learned'] and not r['whiteBottom'], r)
for i in range(1, len(game)):
    r = c.see(game[i]); check(f'game move {i}', r['fen'].split()[:3] == game[i]['fen'].split()[:3], f"{r} {game[i]['fen']}")
r = Core(sets).see(game[9]); check('remembers after a restart', r['fen'].split()[0] == game[9]['fen'].split()[0], r)

# 3. moves and grades
def one(fen, bottom, ms=700):
    j = render([dict(fen=fen, bottom=bottom, theme='brown')])[0]; c = Core(); c.see(j); return c.ask(f'analyze {ms}'), c
for name, fen, bottom, san, grades in [
    ('smothered mate', '6rk/6pp/8/6N1/8/8/8/6K1 w - - 0 1', 'w', 'Nf7#', None),
    ('queen sac mate', '5r1k/6pp/7N/8/2Q5/8/8/6K1 w - - 0 1', 'w', 'Qg8+', None),
    ('opera game', '4kb1r/p2n1ppp/4q3/4p1B1/4P3/1Q6/PPP2PPP/2KR4 w k - 0 1', 'w', 'Qb8+', {'brilliant'}),
    ('black mates', '6k1/5ppp/8/8/8/1r6/5PPP/6K1 b - - 0 1', 'b', 'Rb1#', None),
]:
    r, _ = one(fen, bottom); l = r['lines'][0] if r['lines'] else {}
    check(name, r['fen'].split()[0] == fen.split()[0] and bool(l) and (san is None or l['san'] == san) and (not grades or l['grade'] in grades), r)
    if '-v' in sys.argv: print('    ', [(x['san'], x['grade'], x['cp'], x['mate']) for x in r['lines'][:4]])
# your own move gets graded after it is played
b = chess.Board(); seq = [dict(fen=b.fen(), bottom='w', theme='green')]
for m in ['f3', 'e5', 'g4', 'Qh4#']: b.push_san(m); seq.append(dict(fen=b.fen(), bottom='w', theme='green'))
render(seq); c = Core(); got = []
for j in seq: c.see(j); got.append(c.ask('analyze 300'))
check('g4 is a blunder', got[3]['played'] == 'g4' and got[3]['playedGrade'] == 'blunder', got[3])
check('best reply is mate', got[3]['lines'][0]['san'] == 'Qh4#', got[3]); check('sees the mate', got[4]['over'] == 'checkmate' and got[4]['playedGrade'] in ('best', 'great'), got[4])
# no board on screen
Image.new('RGBA', (590, 1283), 'white').save(f'{tmp}/x.png'); open(f'{tmp}/x.raw', 'wb').write(Image.new('RGBA', (590, 1283), 'white').tobytes())
check('blank screen', Core().see({'raw': f'{tmp}/x.raw'})['status'] == 'noboard')
print('failed:', fails); sys.exit(bool(fails))
