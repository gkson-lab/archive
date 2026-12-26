"""gets piece artwork from npm into build/pieces, for make_seed.py and test_pieces.py. the artwork isn't kept in the repo."""
import io, os, re, tarfile, urllib.request
here = os.path.dirname(os.path.abspath(__file__)); out = os.path.join(here, '..', 'build', 'pieces')
F = 'chess-fen2img-2/-/chess-fen2img-2-1.1.0.tgz'; O = 'chessboardjs/-/chessboardjs-0.0.1.tgz'
KNOWN = {n: (F, f'src/resources/{n}/') for n in 'neo neo_wood wood glass game_room game_room_gothic game_room_space alpha cheq leipzig merida'.split()}
KNOWN |= {'uscf': (O, 'www/img/chesspieces/uscf/'), 'chessnut': ('@mirasen/chessboard/-/chessboard-1.5.5.tgz', 'assets/pieces/chessnut/')}
# never shipped, so the test can see how it does with pieces it hasn't met
UNSEEN = {'giga': ('gigaboard/-/gigaboard-1.10.0.tgz', 'dist/pieces-svg/giga-diagram/'), 'alepot': ('@alepot55/chessboardjs/-/chessboardjs-2.3.0.tgz', 'assets/themes/alepot/'),
          'cbp': ('chessboard-package/-/chessboard-package-1.3.38.tgz', 'assets/ChessPieces/')}
def key(f):
    low = f.rsplit('.', 1)[0].lower(); m = re.fullmatch(r'([wb])[-_]?([kqrbnp])', low)
    if m: return m[1] + m[2]
    m = re.fullmatch(r'(?:chess_)?([kqrbnp])[-_]?([wbld]|lt|dt|white|black)(45)?', low)
    if m: return ('w' if m[2][0] in 'wl' else 'b') + m[1]
    c, q = re.search('white|black|light|dark', low), re.search('king|queen|rook|bishop|knight|pawn', low)
    return ('w' if c[0][0] in 'wl' else 'b') + ('n' if q[0] == 'knight' else q[0][0]) if c and q else None
def fetch():
    sets, tars = {}, {}
    for n, (url, d) in {**KNOWN, **UNSEEN}.items():
        p = os.path.join(out, n)
        if not os.path.isdir(p) or len(os.listdir(p)) < 12:
            if url not in tars: tars[url] = tarfile.open(fileobj=io.BytesIO(urllib.request.urlopen('https://registry.npmjs.org/' + url, timeout=60).read()))
            os.makedirs(p, exist_ok=True)
            for m in tars[url].getmembers():
                a, f = os.path.split(m.name)
                if m.isfile() and a == 'package/' + d.rstrip('/') and re.search(r'\.(svg|png)$', f) and key(f): open(os.path.join(p, key(f) + f[-4:]), 'wb').write(tars[url].extractfile(m).read())
        sets[n] = {f[:2]: os.path.join(os.path.abspath(p), f) for f in os.listdir(p)}
    return sets
