// draws phone screenshots of chess apps. stdin: [{out, fen, bottom, theme, last:[sq,sq], dots:[sq], set, left, right, top: where the board sits, bar: a browser's bar, pip: [x, y, width] a floating window}]
const { chromium } = require('playwright'), fs = require('fs'), path = require('path');
const T = {
  brown: ['#f0d9b5', '#b58863', '#161512', 0, 170], green: ['#ebecd0', '#739552', '#302e2b', 0, 210],
  blue: ['#dee3e6', '#8ca2ad', '#ffffff', 10, 240], grey: ['#dcd8cf', '#65707f', '#0b0b0d', 24, 300],
};
const art = {}; for (const f of fs.readdirSync(path.join(__dirname, 'pieces'))) if (f.endsWith('.svg')) art[f[0] + f[1]] = 'data:image/svg+xml;base64,' + fs.readFileSync(path.join(__dirname, 'pieces', f)).toString('base64');
const uri = f => { const e = f.split('.').pop(); return art[f] = art[f] || `data:image/${e === 'svg' ? 'svg+xml' : e};base64,` + fs.readFileSync(f).toString('base64'); };
const glyph = { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞', P: '♟' };
const page = j => {
  const [l, d, bg, m0, top0] = T[j.theme], m = j.left ?? m0, top = j.top ?? top0, s = (402 - m - (j.right ?? m)) / 8; let h = '';
  const rows = j.fen.split(' ')[0].split('/').map(r => r.replace(/\d/g, n => '.'.repeat(n)));
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const R = j.bottom === 'b' ? 7 - r : r, C = j.bottom === 'b' ? 7 - c : c, sq = 'abcdefgh'[C] + (8 - R), p = rows[R][C];
    const dark = (r + c) & 1; let x = '';
    if ((j.last || []).includes(sq)) x += '<i style="position:absolute;inset:0;background:rgba(255,255,51,.5)"></i>';
    if (c === 0) x += `<b style="position:absolute;left:2px;top:1px;font:600 10px sans-serif;color:${dark ? l : d}">${8 - R}</b>`;
    if (r === 7) x += `<b style="position:absolute;right:2px;bottom:1px;font:600 10px sans-serif;color:${dark ? l : d}">${'abcdefgh'[C]}</b>`;
    if (p !== '.') { const w = p === p.toUpperCase(), P = p.toUpperCase();
      x += j.set === 'glyph' ? `<span style="position:absolute;inset:0;font:${s * .86}px/${s}px 'DejaVu Sans';text-align:center;color:${w ? '#f8f8f8' : '#4b4847'};-webkit-text-stroke:.8px ${w ? '#777' : '#222'}">${glyph[P]}</span>`
        : `<img style="position:absolute;inset:0;width:100%;height:100%" src="${j.art ? uri(j.art[(w ? 'w' : 'b') + p.toLowerCase()]) : art[(w ? 'w' : 'b') + P]}">`; }
    if ((j.dots || []).includes(sq)) x += `<i style="position:absolute;left:34%;top:34%;width:32%;height:32%;border-radius:50%;background:rgba(0,0,0,.18)"></i>`;
    h += `<div style="position:absolute;left:${m + c * s}px;top:${top + r * s}px;width:${s}px;height:${s}px;background:${dark ? d : l}">${x}</div>`;
  }
  return `<body style="margin:0;background:${bg};color:#999;font:16px sans-serif"><p style="padding:70px 16px 0">bot, 1500<span style="float:right">5:00</span></p>${h}<p style="position:absolute;top:720px;left:16px">you. moves 1. e4 e5 2. Nf3</p><button style="position:absolute;top:790px;left:16px;padding:14px 60px">resign</button>${j.bar ? `<div style="position:absolute;left:0;bottom:0;width:100%;height:96px;background:#f4f4f6;color:#222;text-align:center;line-height:60px">chess site</div>` : ''}${j.pip ? `<div style="position:absolute;left:${j.pip[0]}px;top:${j.pip[1]}px;width:${j.pip[2]}px;height:${j.pip[2] * 300 / 640}px;border-radius:12px;background:#000;color:#fff;font:700 24px sans-serif;text-align:center">Nf7#</div>` : ''}`;
};
(async () => {
  const jobs = JSON.parse(fs.readFileSync(0)), b = await chromium.launch();
  const work = async () => { const p = await b.newPage({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 3 });
    for (let j; (j = jobs.shift());) { await p.setContent(page(j)); await p.screenshot({ path: j.out }); } };
  await Promise.all([work(), work(), work()]); await b.close();
})();
