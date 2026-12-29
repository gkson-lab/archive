// arrow keys and the two buttons step through the page like slides
const parts = [...document.querySelectorAll('.f section')], out = document.querySelector('.keys output');
const at = () => { let n = 0; parts.forEach((s, i) => { if (s.getBoundingClientRect().top < innerHeight * .4) n = i; }); return n; };
const show = () => { out.value = `${at() + 1} / ${parts.length}`; };
const go = (d) => parts[Math.max(0, Math.min(parts.length - 1, at() + d))].scrollIntoView();
document.querySelector('.keys').hidden = false;
document.querySelectorAll('.keys button').forEach((b) => b.addEventListener('click', () => go(+b.value)));
addEventListener('keydown', (e) => { if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.target.closest('input,textarea,select,.tbl,.wallbox')) return; const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) { e.preventDefault(); go(d); } });
addEventListener('scroll', show, { passive: true }); show();
