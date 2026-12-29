// runs one axiom version. messages: {cmd:'load',name}, {cmd:'new'}, {cmd:'go',id,moves,ms}
let ax;
onmessage = async e => {
  const d = e.data;
  try {
    if (d.cmd === 'load') { importScripts('engines/' + d.name + '.js'); ax = await Axiom({ locateFile: f => 'engines/' + f }); ax._ax_init(16); postMessage({ ready: true }); }
    else if (d.cmd === 'new') ax._ax_new();
    else if (d.cmd === 'go') { const [move, cp, depth] = ax.ccall('ax_go', 'string', ['string', 'number', 'number'], [d.moves.join(' '), d.ms, 0]).split(' '); postMessage({ id: d.id, move, cp: +cp, depth: +depth }); }
  } catch (err) { postMessage({ id: d.id, error: String(err && err.message || err) }); }
};
