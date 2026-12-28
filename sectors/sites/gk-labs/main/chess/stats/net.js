/* runs axiom's neural net in the browser, the same whole-number sums as the engine, and says what each part of it adds.
   layout: 768 inputs (piece x square, seen from each side) -> H neurons per side -> 1, with one set of output weights per piece count.
   from net 6 on there are 1554 more inputs for what is in danger, the same as src/danger.h in the engine */
(function (root) {
  'use strict';
  var QA = 255, QB = 64, SCALE = 400, PIECES = 'PNBRQKpnbrqk';
  function Net(buf, H, B) {
    var a = new Int16Array(buf), n = a.length - H - B * 2 * H - B;
    if (n !== 768 * H && n !== 2322 * H) throw new Error('this net has a layout the page does not know');
    this.H = H; this.B = B; this.sees = n > 768 * H; this.fw = a.subarray(0, n); this.fb = a.subarray(n, n + H); this.ow = a.subarray(n + H, n + H + B * 2 * H); this.ob = a.subarray(n + H + B * 2 * H);
  }
  // [piece 0-11, square 0-63 with a1 = 0] for each piece, and the side to move
  function read(fen) {
    var f = fen.split(' '), l = []; f[0].split('/').forEach(function (r, y) { var x = 0; for (var i = 0; i < r.length; i++) { var c = r[i]; if (c >= '1' && c <= '8') x += +c; else { l.push([PIECES.indexOf(c), (7 - y) * 8 + x]); x++; } } });
    return { list: l, black: f[1] === 'b' ? 1 : 0 };
  }
  var N = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]], DG = [[1, 1], [1, -1], [-1, 1], [-1, -1]], ST = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  // rows for both views, and the squares of pieces that hang or are attacked by something cheaper
  function danger(list) {
    var bd = new Int8Array(64).fill(-1), king = [-1, -1], by = [], out = [[], []], hang = [], cheap = [], c, t, j; // by[c][t]: squares side c attacks with that kind of piece
    list.forEach(function (x) { bd[x[1]] = x[0]; if (x[0] % 6 === 5) king[x[0] > 5 ? 1 : 0] = x[1]; });
    for (c = 0; c < 2; c++) { by.push([]); for (t = 0; t < 6; t++) by[c].push(new Uint8Array(64)); }
    list.forEach(function (x) {
      var c = x[0] > 5 ? 1 : 0, t = x[0] % 6, f = x[1] & 7, r = x[1] >> 3, m = by[c][t];
      (t === 0 ? (c ? [[1, -1], [-1, -1]] : [[1, 1], [-1, 1]]) : t === 1 ? N : t === 2 ? DG : t === 3 ? ST : DG.concat(ST)).forEach(function (d) {
        for (var a = f + d[0], b = r + d[1]; a >= 0 && a < 8 && b >= 0 && b < 8; a += d[0], b += d[1]) { m[b * 8 + a] = 1; if (t < 2 || t === 5 || bd[b * 8 + a] >= 0) break; }
      });
    });
    function hit(c, s, below) { for (var t = 0; t < below; t++) if (by[c][t][s]) return true; return false; }
    list.forEach(function (x) {
      var c = x[0] > 5 ? 1 : 0, t = x[0] % 6, s = x[1], base; if (t === 5) return;
      if (hit(1 - c, s, 6) && !hit(c, s, 6)) { base = 768; hang.push(s); } else if (t && hit(1 - c, s, t < 3 ? 1 : t === 3 ? 3 : 4)) { base = 1536; cheap.push(s); } else return;
      out[0].push(base + feat(0, x[0], s)); out[1].push(base + feat(1, x[0], s));
    });
    for (c = 0; c < 2; c++) for (j = 0; j < 64; j++) if (king[c] >= 0 && by[c][5][j] && hit(1 - c, j, 6) && !hit(c, j, 5)) {
      var df = (j & 7) - (king[c] & 7) + 1, dr = (j >> 3) - (king[c] >> 3); out[c].push(2304 + (c ? 1 - dr : 1 + dr) * 3 + df); out[1 - c].push(2313 + (c ? 1 + dr : 1 - dr) * 3 + df);
    }
    return { rows: out, hang: hang, cheap: cheap };
  }
  function feat(view, pc, s) { return view ? ((pc + 6) % 12) * 64 + (s ^ 56) : pc * 64 + s; }
  Net.prototype.sums = function (list) { // both sides' neurons before the cut-off
    var H = this.H, out = [new Int32Array(H), new Int32Array(H)], more = this.sees ? danger(list).rows : [[], []];
    for (var v = 0; v < 2; v++) { out[v].set(this.fb); var rows = list.map(function (x) { return feat(v, x[0], x[1]); }).concat(more[v]); for (var k = 0; k < rows.length; k++) { var o = rows[k] * H; for (var i = 0; i < H; i++) out[v][i] += this.fw[o + i]; } }
    return out;
  };
  Net.prototype.set = function (pieces) { return Math.floor((pieces - 1) * this.B / 32); };
  Net.prototype.out = function (acc, black, b) { // the engine's number: hundredths of a pawn for the side to move
    var H = this.H, s = 0; for (var k = 0; k < 2; k++) { var a = acc[black ^ k], o = (b * 2 + k) * H; for (var i = 0; i < H; i++) { var v = a[i] < 0 ? 0 : a[i] > QA ? QA : a[i]; s += v * v * this.ow[o + i]; } }
    return Math.trunc((Math.trunc(s / QA) + this.ob[b]) * SCALE / (QA * QB));
  };
  Net.prototype.eval = function (fen) { var p = read(fen); return this.out(this.sums(p.list), p.black, this.set(p.list.length)); };
  // everything the page draws, from white's side: neurons[white's view, black's view] in hundredths of a pawn, the answer of each output set, and what each piece is worth here
  Net.prototype.explain = function (fen) {
    var p = read(fen), acc = this.sums(p.list), b = this.set(p.list.length), H = this.H, sign = p.black ? -1 : 1, me = this, on = 0, neurons = [new Float32Array(H), new Float32Array(H)], sets = [], worth = {};
    for (var v = 0; v < 2; v++) for (var i = 0, o = (b * 2 + (v ^ p.black)) * H; i < H; i++) { var a = Math.max(0, Math.min(QA, acc[v][i])); if (a) on++; neurons[v][i] = sign * a * a * this.ow[o + i] / QA * SCALE / (QA * QB); }
    for (var k = 0; k < this.B; k++) sets.push(sign * this.out(acc, p.black, k));
    p.list.forEach(function (x, j) { if (x[0] % 6 === 5) return; worth['abcdefgh'[x[1] & 7] + ((x[1] >> 3) + 1)] = sets[b] - sign * me.out(me.sums(p.list.filter(function (_, n) { return n !== j; })), p.black, b); });
    return { score: sets[b], set: b, sets: sets, neurons: neurons, on: on, bias: sign * this.ob[b] * SCALE / (QA * QB), worth: worth, danger: this.sees ? danger(p.list) : null };
  };
  // what one neuron looks for: its input weights as 12 boards, own pieces first, a1 = 0, from the side it belongs to
  Net.prototype.wants = function (i) { var r = []; for (var p = 0; p < 12; p++) { var b = new Int16Array(64); for (var s = 0; s < 64; s++) b[s] = this.fw[(p * 64 + s) * this.H + i]; r.push(b); } return r; };
  if (typeof module !== 'undefined') module.exports = Net; else root.AxiomNet = Net;
})(this);
