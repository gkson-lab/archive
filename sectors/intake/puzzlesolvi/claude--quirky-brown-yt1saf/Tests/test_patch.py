"""like the windows app: once a board is found only that patch of the screen is looked at. when the next board is somewhere else, or bigger, it must still be read, and nothing else in between."""
import json, os, subprocess, sys, tempfile
from PIL import Image
import make_screen as M
h = os.path.dirname(os.path.abspath(__file__)); f = tempfile.mktemp(); bad = 0
p = subprocess.Popen([f'{h}/../build/cli', ''], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True); p.stdin.write('desktop\n'); box = None; lost = True
for i in (4, 5, 6, 0, 1, 2, 6, 4, 1, 5):
    want = M.sit[i][0]; im = Image.open(f'{h}/../build/sit/{i}.png').convert('RGBA'); looks = 0; seen = ''
    while looks < 8 and seen != want:
        q = im; part = box and not lost
        if part: q = Image.new('RGBA', im.size, (0, 0, 0, 255)); q.paste(im.crop(box), box[:2])
        open(f, 'wb').write(q.tobytes()); p.stdin.write(f'1024 768 {f}\n'); p.stdin.flush(); r = json.loads(p.stdout.readline()); looks += 1; b = r.get('board'); ok = r['status'] in ('same', 'new'); lost = not ok
        if part and b and (b[0] < box[0] or b[1] < box[1] or b[0] + b[2] > box[2] + 1 or b[1] + b[2] > box[3] + 1): p.stdin.write('lost\n'); box = None; continue
        if ok: box = (max(0, int(b[0]) - 4), max(0, int(b[1]) - 4), min(1024, int(b[0] + b[2]) + 4), min(768, int(b[1] + b[2]) + 4)); seen = r['fen'].split(' ')[0]
        if ok and r['status'] == 'new' and seen != want: bad += 1; print('made up', i, seen)
    if seen != want: bad += 1; print('lost', i, r)
    else: print(i, 'read in', looks, 'looks')
os.remove(f); print('failed:', bad); sys.exit(bool(bad))
