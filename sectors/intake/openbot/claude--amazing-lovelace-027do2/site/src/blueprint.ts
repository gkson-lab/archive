// The BLUE secret: ↑ ↑ ↑ ↓ ↓ ↓ B L U E. A dog-ear appears in the bottom-right corner; drag it and the page peels back
// like paper to show the blueprint underneath, where the agents are still building openbot: a crane stacking its
// layers, bots coding at terminals, and a plan of how a message travels through the app, part by part.
import gsap from 'gsap';
import { $, $$, escape, toast } from './ui';

type Pt = { x: number; y: number };
const CODE = ['ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'b', 'l', 'u', 'e'];

// ---------- the parts of openbot, as drawn on the plan ----------

interface Part {
  id: string;
  label: string;
  x: number; // percent of the plan's width
  y: number; // 0–60, the plan's height in units
  what: string;
  how: string;
  file: string;
}

const PARTS: Part[] = [
  { id: 'you', label: 'You', x: 6, y: 30, what: 'You type a message, press Enter, and pick who answers: openbot or another agent with @.', how: 'Everything you see is the app. Nothing you type goes anywhere until the engine decides where it should go.', file: '—' },
  { id: 'app', label: 'Desktop app', x: 24, y: 30, what: 'The window: a Tauri 2 shell written in Rust, showing a React interface built with Vite and Tailwind.', how: 'At launch it starts the engine as a sidecar program, hands it a fresh random token and only talks to it on 127.0.0.1. Closing the window stops the engine.', file: 'app/src-tauri/src/lib.rs' },
  { id: 'api', label: 'Engine API', x: 42, y: 30, what: 'The engine is a Bun program with a small local HTTP API. Answers stream back as server-sent events, word by word.', how: 'Every request must carry the token the app was given at launch, so other programs on your PC can’t use it.', file: 'engine/src/server.ts' },
  { id: 'chats', label: 'Chats', x: 60, y: 14, what: 'Runs a turn: builds the prompt from the agent’s job and personality, recalls memories, calls the model, runs tools, saves everything.', how: 'Tool calls loop: the model asks for a tool, the engine checks permissions, runs it, feeds the result back, until the model answers.', file: 'engine/src/chat.ts' },
  { id: 'roles', label: 'Roles & permissions', x: 60, y: 46, what: 'Each agent is a role: a job, a model, a personality and its own switches for web, files, shell, connectors and memory.', how: 'Before every single action the switch is checked: allow runs it, deny refuses and tells the model why, ask stops and shows you an approval card.', file: 'engine/src/roles.ts · approvals.ts' },
  { id: 'gateway', label: 'Model gateway', x: 80, y: 14, what: 'One door to every model. It speaks to Ollama on your PC and, when you add keys, to OpenAI, Anthropic and OpenRouter.', how: 'Model ids look like ollama/qwen3:8b or anthropic/…; the gateway picks the provider from the prefix and streams its reply in one common shape.', file: 'engine/src/models/gateway.ts' },
  { id: 'ollama', label: 'Ollama (your GPU)', x: 96, y: 4, what: 'Runs open models like Qwen3 and gpt-oss on your graphics card. Free per message, and nothing leaves the PC.', how: 'openbot measures your card and picks a context length that fits, so the model doesn’t spill into slow system memory.', file: 'engine/src/ollama.ts · hardware.ts' },
  { id: 'cloud', label: 'GPT · Claude', x: 96, y: 24, what: 'Only used when you connect them: a key you paste, or signing in with OpenRouter.', how: 'OpenRouter sign-in is real OAuth with PKCE: the browser comes back to the engine with a code, which it trades for a key.', file: 'engine/src/openrouter.ts' },
  { id: 'tools', label: 'Tools & connectors', x: 82, y: 46, what: 'Web search and reading pages, your files, the shell, and MCP connectors for services like GitHub, Notion or Gmail.', how: 'Connectors speak MCP. The catalogue comes from the public MCP registry, and each connector starts switched off.', file: 'engine/src/tools/ · tools/mcp.ts' },
  { id: 'memory', label: 'Memory', x: 42, y: 54, what: 'Each agent keeps a private memory and reads the shared one. You can read, edit and delete every line.', how: 'Memories are embedded with a small local model and recalled by meaning. If that model isn’t there, recall falls back to matching words.', file: 'engine/src/memory.ts' },
  { id: 'search', label: 'Search & storage', x: 24, y: 54, what: 'Chats, memories and settings live in one SQLite file in your user folder.', how: 'A full-text index (SQLite FTS5) covers every question and answer, which is how Ctrl Shift F searches all chats at once.', file: 'engine/src/db.ts' },
  { id: 'keys', label: 'Keychain', x: 24, y: 6, what: 'API keys go to your operating system’s keychain, never into the database.', how: 'The engine holds keys in memory while it runs and sends each one only to its own service.', file: 'engine/src/secrets.ts' },
  { id: 'remote', label: 'Phone (Tailscale)', x: 6, y: 54, what: 'Opens openbot on your phone or laptop over your private Tailscale network.', how: 'A second server listens only on this PC’s Tailscale address, serves the app’s pages there and asks every device for a paired access key.', file: 'engine/src/remote.ts' },
  { id: 'update', label: 'Updater', x: 6, y: 6, what: 'When the app opens it asks GitHub for a newer openbot and asks you before updating.', how: 'A git clone fast-forwards, a downloaded copy unpacks GitHub’s archive, an installer opens the release page. Then the start file rebuilds.', file: 'engine/src/update.ts' },
];
const EDGES: [string, string][] = [
  ['you', 'app'],
  ['app', 'api'],
  ['api', 'chats'],
  ['api', 'roles'],
  ['chats', 'gateway'],
  ['gateway', 'ollama'],
  ['gateway', 'cloud'],
  ['roles', 'tools'],
  ['api', 'memory'],
  ['api', 'search'],
  ['app', 'keys'],
  ['remote', 'api'],
  ['update', 'app'],
  ['chats', 'roles'],
];
const TRIP: [string, string][] = [
  ['you', 'You ask: “Is gpt-oss good at tool calls?”'],
  ['app', 'The app posts it to the engine with its launch token.'],
  ['api', 'The engine checks the token and opens an event stream back to the window.'],
  ['chats', 'Chats builds the prompt from the agent’s job and personality.'],
  ['memory', 'Memory recalls what’s relevant, from the agent’s own memory and the shared one.'],
  ['chats', 'With the memories in, the prompt goes to the model.'],
  ['gateway', 'The gateway sees ollama/… and picks the local provider.'],
  ['ollama', 'The model runs on your graphics card and asks to search the web.'],
  ['roles', 'Researcher’s web switch says allow, so the search may run.'],
  ['tools', 'The pages are read and handed back to the model.'],
  ['gateway', 'The model writes the answer, a few words at a time.'],
  ['api', 'Each piece streams to the window as a server-sent event.'],
  ['you', 'You read it as it’s written, with numbered sources. Then it’s saved and indexed.'],
];

// ---------- what the bots type at their terminals ----------

const SNIPPETS: { who: string; file: string; color: string; lines: string[] }[] = [
  {
    who: 'Coder',
    file: 'engine/src/server.ts',
    color: '#ffb547',
    lines: [
      "route('POST', '/chats/:id/send', async (req) => {",
      '  const body = SendBody.parse(await req.json());',
      '  const stream = engine.chats.send(id, body);',
      '  return sse(stream); // words flow as they come',
      '});',
      '$ bun test',
      '✓ 95 pass · 0 fail',
    ],
  },
  {
    who: 'Planner',
    file: 'tasks.md',
    color: '#ff6a2c',
    lines: ['## Today', '- [x] rail, chat list, side panel', '- [x] command palette (Ctrl K)', '- [ ] updater: ask before updating', '- [ ] blueprint for the site', '', 'next → hand the updater to Coder'],
  },
  {
    who: 'Researcher',
    file: 'engine/src/deepsearch.ts',
    color: '#3fd7ff',
    lines: ['const plan = await planQueries(question, 3);', 'for (const q of plan) {', '  const hits = await web.search(q);', '  pages.push(...(await read(hits)));', '}', 'drop(pages, sameAsAnother);', 'return answerWithSources(pages);'],
  },
  {
    who: 'Writer',
    file: 'README.md',
    color: '#ff8a7a',
    lines: ['# openbot', '', 'The open-source AI that lives on your PC.', '', '## Start openbot', '| Windows | Double-click start.bat |', '| Mac     | start.command          |'],
  },
];

// A line-drawn bot for the plan. Gear: a hard hat, or none.
const bot = (cls: string, hat = true) => `<g class="${cls}">
  <rect class="b-body" x="-16" y="22" width="32" height="30" rx="8"/>
  <line class="b-arm b-arm-l" x1="-16" y1="30" x2="-30" y2="44"/>
  <line class="b-arm b-arm-r" x1="16" y1="30" x2="30" y2="44"/>
  <line x1="-8" y1="52" x2="-8" y2="66"/><line x1="8" y1="52" x2="8" y2="66"/>
  <rect class="b-head" x="-24" y="-18" width="48" height="38" rx="14"/>
  <rect x="-16" y="-10" width="32" height="22" rx="7"/>
  <rect class="b-eye" x="-9" y="-5" width="5" height="11" rx="2.5"/><rect class="b-eye" x="4" y="-5" width="5" height="11" rx="2.5"/>
  ${hat ? '<path class="b-hat" d="M-27 -16 Q-26 -36 0 -37 Q26 -36 27 -16 Z M-32 -16 H32"/>' : '<line x1="0" y1="-18" x2="0" y2="-28"/><circle cx="0" cy="-31" r="3"/>'}
</g>`;

const SITE = `<svg class="bp-site" viewBox="0 0 1200 460" role="img" aria-label="Bots building openbot's layers with a crane">
  <defs><marker id="bp-arrow" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z"/></marker></defs>
  <line class="bp-ground" x1="0" y1="420" x2="1200" y2="420"/>
  <g class="bp-hatch">${Array.from({ length: 60 }, (_, i) => `<line x1="${i * 20}" y1="420" x2="${i * 20 - 14}" y2="434"/>`).join('')}</g>
  <!-- the crane -->
  <g class="bp-crane">
    <rect x="900" y="60" width="26" height="360"/>
    ${Array.from({ length: 12 }, (_, i) => `<line x1="900" y1="${60 + i * 30}" x2="926" y2="${90 + i * 30}"/><line x1="926" y1="${60 + i * 30}" x2="900" y2="${90 + i * 30}"/>`).join('')}
    <rect x="380" y="46" width="660" height="18"/>
    ${Array.from({ length: 22 }, (_, i) => `<line x1="${380 + i * 30}" y1="46" x2="${410 + i * 30}" y2="64"/>`).join('')}
    <rect x="1000" y="64" width="40" height="36"/>
    <line x1="913" y1="20" x2="913" y2="60"/><line x1="913" y1="20" x2="400" y2="46"/><line x1="913" y1="20" x2="1030" y2="46"/>
    <rect x="890" y="30" width="46" height="30" class="bp-cab"/>
  </g>
  <g class="bp-trolley">
    <rect x="-14" y="64" width="28" height="10"/>
    <line class="bp-cable" x1="0" y1="74" x2="0" y2="150"/>
    <g class="bp-load"><path d="M-8 150 Q0 160 8 150"/><rect x="-80" y="160" width="160" height="44" class="bp-block"/><text x="0" y="188">Updater</text></g>
  </g>
  <!-- the stack of layers -->
  <g class="bp-stack">
    <rect x="300" y="372" width="460" height="48" class="bp-block"/><text x="530" y="402">Ollama · your graphics card</text>
    <rect x="320" y="324" width="420" height="48" class="bp-block"/><text x="530" y="354">Engine · Bun · local API</text>
    <rect x="340" y="276" width="380" height="48" class="bp-block"/><text x="530" y="306">App · React + Vite</text>
    <rect x="360" y="228" width="340" height="48" class="bp-block bp-new"/><text x="530" y="258">Tauri shell · Rust</text>
  </g>
  <!-- scaffold -->
  <g class="bp-scaffold">${Array.from({ length: 5 }, (_, i) => `<line x1="${250 + i * 10}" y1="420" x2="${250 + i * 10}" y2="220"/>`).join('')}${Array.from({ length: 5 }, (_, i) => `<line x1="240" y1="${420 - i * 48}" x2="300" y2="${420 - i * 48}"/>`).join('')}</g>
  <!-- dimensions -->
  <g class="bp-dim"><line x1="300" y1="446" x2="760" y2="446" marker-start="url(#bp-arrow)" marker-end="url(#bp-arrow)"/><text x="530" y="442">4 layers · 1 app</text></g>
  <g class="bp-dim"><line x1="790" y1="228" x2="790" y2="420" marker-start="url(#bp-arrow)" marker-end="url(#bp-arrow)"/><text x="800" y="330" text-anchor="start">runs on your PC</text></g>
  <!-- the bots -->
  <g transform="translate(270 168)">${bot('bp-bot bp-hammer')}<g class="bp-tool"><line x1="30" y1="44" x2="48" y2="24"/><rect x="42" y="14" width="16" height="10"/></g></g>
  <g class="bp-walker"><g transform="translate(0 354)">${bot('bp-bot bp-walk')}<rect x="-60" y="26" width="120" height="8" class="bp-beam"/></g></g>
  <g transform="translate(1100 354)">${bot('bp-bot bp-read', false)}<g class="bp-roll"><rect x="-44" y="30" width="38" height="26" rx="3"/><line x1="-40" y1="38" x2="-12" y2="38"/><line x1="-40" y1="46" x2="-18" y2="46"/></g></g>
  <g transform="translate(668 168)">${bot('bp-bot bp-weld')}<g class="bp-sparks"><line x1="30" y1="50" x2="44" y2="46"/><line x1="30" y1="50" x2="40" y2="60"/><line x1="30" y1="50" x2="46" y2="56"/></g></g>
  <text class="bp-note" x="0" y="112">FIG. 1 · Layers, bottom to top.</text><text class="bp-note" x="0" y="132">The crane brings the next piece.</text>
</svg>`;

const markup = () => `
<div class="bp-scroll" data-lenis-prevent>
  <header class="bp-head">
    <div><p class="bp-kicker">Sheet 01 of 01 · Rev. current</p><h2>openbot, under the hood</h2><p class="bp-lede">You peeled the page. Underneath, the agents are still building it. Click any part of the plan to read how it works, or send a message through it and watch where it goes.</p></div>
    <dl class="bp-title"><div><dt>Project</dt><dd>openbot</dd></div><div><dt>Drawn by</dt><dd>Coder, Planner, Researcher, Writer</dd></div><div><dt>Scale</dt><dd>1 : 1</dd></div><div><dt>Licence</dt><dd>MIT</dd></div></dl>
  </header>

  <section class="bp-sec"><p class="bp-num">A</p><h3>The build site</h3>${SITE}</section>

  <section class="bp-sec"><p class="bp-num">B</p><h3>The terminal floor</h3>
    <p class="bp-sub">Each agent works in its own file. What they type is close to what’s really in the repository.</p>
    <div class="bp-desks">${SNIPPETS.map(
      (s, i) => `<div class="bp-desk" style="--c:${s.color}">
        <svg viewBox="-60 -50 120 130" class="bp-desk-bot">${bot('bp-bot bp-type', false)}<line class="bp-table" x1="-60" y1="62" x2="60" y2="62"/></svg>
        <div class="bp-term"><p class="bp-term-bar"><i></i><i></i><i></i><span>${escape(s.who)} · ${escape(s.file)}</span></p><pre data-term="${i}"></pre></div>
      </div>`,
    ).join('')}</div>
  </section>

  <section class="bp-sec"><p class="bp-num">C</p><h3>How a message travels</h3>
    <div class="bp-plan-wrap">
      <div class="bp-plan">
        <svg class="bp-wires" viewBox="0 0 100 60" preserveAspectRatio="none">${EDGES.map(([a, b]) => {
          const p = PARTS.find((x) => x.id === a)!;
          const q = PARTS.find((x) => x.id === b)!;
          return `<line data-e="${a}-${b}" x1="${p.x}" y1="${p.y}" x2="${q.x}" y2="${q.y}" vector-effect="non-scaling-stroke"/>`;
        }).join('')}</svg>
        ${PARTS.map((p, i) => `<button type="button" class="bp-part" data-part="${p.id}" style="left:${p.x}%;top:${(p.y / 60) * 100}%"><small>${String(i + 1).padStart(2, '0')}</small>${escape(p.label)}</button>`).join('')}
        <span class="bp-packet" aria-hidden="true"></span>
      </div>
      <aside class="bp-info" aria-live="polite"></aside>
    </div>
    <div class="bp-trip"><button type="button" class="bp-btn" data-trip>Send a message through it</button><p data-trip-say>Thirteen stops from your keyboard to an answer.</p></div>
  </section>

  <section class="bp-sec"><p class="bp-num">D</p><h3>Notes</h3>
    <ol class="bp-notes">
      <li><b>Two programs, one app.</b> The Rust window and the Bun engine are separate processes. The window starts the engine with a random token and an open port, and they talk over 127.0.0.1 only.</li>
      <li><b>Streaming.</b> Answers, thinking steps, tool calls and approvals arrive as server-sent events, so the window shows them as they happen.</li>
      <li><b>Permissions are checked every time,</b> not once per chat. An agent set to ask waits for your answer before each action.</li>
      <li><b>Context fits your card.</b> The engine reads your graphics card and sets the context length so the model stays in fast memory.</li>
      <li><b>Search is local.</b> SQLite’s FTS5 index covers every message, kept in step by triggers when chats change.</li>
      <li><b>Keys never touch the database.</b> They live in the OS keychain and only go to their own service.</li>
      <li><b>Updates ask first.</b> Git clones fast-forward and refuse if you changed files; downloads unpack GitHub’s archive; then the start file rebuilds.</li>
      <li><b>Your phone uses a second server</b> that only listens on the Tailscale address and wants a paired key.</li>
    </ol>
  </section>
  <p class="bp-foot">Press Esc or “Put the page back” to return. The secret: ↑ ↑ ↑ ↓ ↓ ↓ B L U E.</p>
</div>
<button type="button" class="bp-close">Put the page back</button>`;

// ---------- the peel ----------

/** The part of the polygon on the side of the line (through m, facing n) where (p − m)·n ≥ 0. */
function clip(poly: Pt[], m: Pt, n: Pt): Pt[] {
  const side = (p: Pt) => (p.x - m.x) * n.x + (p.y - m.y) * n.y;
  const out: Pt[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const sa = side(a);
    const sb = side(b);
    if (sa >= 0) out.push(a);
    if (sa * sb < 0) {
      const t = sa / (sa - sb);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}
const reflect = (p: Pt, m: Pt, n: Pt): Pt => {
  const d = (p.x - m.x) * n.x + (p.y - m.y) * n.y;
  return { x: p.x - 2 * d * n.x, y: p.y - 2 * d * n.y };
};
const poly = (ps: Pt[]) => (ps.length ? `polygon(${ps.map((p) => `${p.x.toFixed(1)}px ${p.y.toFixed(1)}px`).join(',')})` : 'polygon(0 0,0 0,0 0)');

export function blueprint(o: { reduced: boolean; pause: () => void; resume: () => void }) {
  let unlocked = false;
  let open = false;
  let built = false;
  const bp = document.createElement('div');
  bp.className = 'bp';
  bp.hidden = true;
  bp.setAttribute('aria-label', 'Blueprint: openbot under the hood');
  const flapWrap = document.createElement('div');
  flapWrap.className = 'bp-flap-wrap';
  flapWrap.hidden = true;
  flapWrap.innerHTML = '<div class="bp-flap"></div>';
  const corner = document.createElement('button');
  corner.className = 'bp-corner';
  corner.type = 'button';
  corner.hidden = true;
  corner.setAttribute('aria-label', 'Peel the page back');
  corner.innerHTML = '<span>peel</span>';
  document.body.append(bp, flapWrap, corner);
  const flap = $('.bp-flap', flapWrap);

  const size = () => ({ w: innerWidth, h: innerHeight });
  /** Draws the peel with the bottom-right corner dragged to p. */
  const draw = (p: Pt) => {
    const { w, h } = size();
    const c = { x: w, y: h };
    const dx = c.x - p.x;
    const dy = c.y - p.y;
    const len = Math.hypot(dx, dy);
    if (len < 1) {
      bp.style.clipPath = poly([]);
      flap.style.clipPath = poly([]);
      return;
    }
    const n = { x: dx / len, y: dy / len };
    const m = { x: (c.x + p.x) / 2, y: (c.y + p.y) / 2 };
    const rect = [
      { x: 0, y: 0 },
      { x: w, y: 0 },
      { x: w, y: h },
      { x: 0, y: h },
    ];
    const gone = clip(rect, m, n);
    bp.style.clipPath = poly(gone);
    flap.style.clipPath = poly(gone.map((q) => reflect(q, m, n)));
    // The back of the paper is lit along the fold.
    const ang = (Math.atan2(n.y, n.x) * 180) / Math.PI + 90;
    flap.style.background = `linear-gradient(${ang}deg, #fff 0%, #fff 40%, #ffd9b0 85%, #ff8000 100%)`;
  };

  const build = () => {
    if (built) return;
    built = true;
    bp.innerHTML = markup();
    terminals();
    plan();
    $('.bp-close', bp).addEventListener('click', () => close());
  };

  // Terminals type their snippets line by line, then start over.
  let typing = false;
  const terminals = () => {
    const pres = $$<HTMLPreElement>('[data-term]', bp);
    if (o.reduced) {
      pres.forEach((p, i) => (p.textContent = SNIPPETS[i]!.lines.join('\n')));
      return;
    }
    typing = true;
    pres.forEach(async (pre, i) => {
      const s = SNIPPETS[i]!;
      await new Promise((r) => setTimeout(r, i * 700));
      while (typing) {
        pre.textContent = '';
        for (const line of s.lines) {
          for (let k = 0; k <= line.length; k++) {
            if (!typing) return;
            pre.innerHTML = `${escape(pre.dataset.done ?? '')}${escape(line.slice(0, k))}<b class="bp-caret"></b>`;
            await new Promise((r) => setTimeout(r, 18 + Math.random() * 40));
          }
          pre.dataset.done = `${pre.dataset.done ?? ''}${line}\n`;
          await new Promise((r) => setTimeout(r, 160));
        }
        await new Promise((r) => setTimeout(r, 2400));
        pre.dataset.done = '';
      }
    });
  };

  const plan = () => {
    const info = $('.bp-info', bp);
    const show = (id: string) => {
      const p = PARTS.find((x) => x.id === id)!;
      $$('.bp-part', bp).forEach((b) => b.classList.toggle('is-on', b.dataset.part === id));
      $$('.bp-wires line', bp).forEach((l) => l.classList.toggle('is-on', l.dataset.e!.split('-').includes(id)));
      info.innerHTML = `<p class="bp-kicker">Part ${String(PARTS.indexOf(p) + 1).padStart(2, '0')}</p><h4>${escape(p.label)}</h4><p><b>What it does.</b> ${escape(p.what)}</p><p><b>How.</b> ${escape(p.how)}</p><p class="bp-file">${escape(p.file)}</p>`;
    };
    show('api');
    $('.bp-plan', bp).addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('.bp-part');
      if (b) show(b.dataset.part!);
    });
    const packet = $('.bp-packet', bp);
    const say = $('[data-trip-say]', bp);
    const btn = $<HTMLButtonElement>('[data-trip]', bp);
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      packet.classList.add('is-on');
      for (const [i, [id, text]] of TRIP.entries()) {
        const p = PARTS.find((x) => x.id === id)!;
        show(id);
        say.textContent = `${i + 1}/${TRIP.length} · ${text}`;
        await gsap.to(packet, { left: `${p.x}%`, top: `${(p.y / 60) * 100}%`, duration: o.reduced || i === 0 ? 0 : 0.7, ease: 'power2.inOut' }).then();
        await new Promise((r) => setTimeout(r, o.reduced ? 400 : 1100));
      }
      packet.classList.remove('is-on');
      btn.disabled = false;
      btn.textContent = 'Send another';
    });
  };

  // Dragging the corner.
  const at: Pt = { x: 0, y: 0 };
  const setP = () => draw(at);
  const peelTo = (x: number, y: number, dur: number) => gsap.to(at, { x, y, duration: o.reduced ? 0 : dur, ease: 'power3.inOut', onUpdate: setP }).then();

  const openFull = async () => {
    const { w, h } = size();
    await peelTo(-w * 1.1, -h * 1.1, 0.9);
    open = true;
    bp.style.clipPath = 'none';
    flapWrap.hidden = true;
    corner.hidden = true;
    bp.classList.add('is-open');
    document.body.classList.add('bp-on');
    $('.bp-close', bp).focus({ preventScroll: true });
  };
  const close = async () => {
    if (!open) return;
    open = false;
    const { w, h } = size();
    at.x = -w * 1.1;
    at.y = -h * 1.1;
    bp.classList.remove('is-open');
    flapWrap.hidden = false;
    setP();
    await peelTo(w, h, 0.9);
    bp.hidden = true;
    flapWrap.hidden = true;
    corner.hidden = false;
    document.body.classList.remove('bp-on');
    o.resume();
    corner.focus({ preventScroll: true });
  };
  const begin = () => {
    build();
    o.pause();
    bp.hidden = false;
    flapWrap.hidden = false;
    const { w, h } = size();
    at.x = w;
    at.y = h;
    setP();
  };

  corner.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    begin();
    const start = { x: e.clientX, y: e.clientY };
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > 4) moved = true;
      at.x = Math.min(innerWidth, ev.clientX);
      at.y = Math.min(innerHeight, ev.clientY);
      setP();
    };
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      const { w, h } = size();
      const pulled = Math.hypot(w - at.x, h - at.y) / Math.hypot(w, h);
      if (!moved || pulled > 0.33) void openFull();
      else
        void peelTo(w, h, 0.5).then(() => {
          bp.hidden = true;
          flapWrap.hidden = true;
          o.resume();
        });
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  });
  corner.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      begin();
      void openFull();
    }
  });
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && open) void close();
  });
  addEventListener('resize', () => !open && !bp.hidden && setP());

  const unlock = () => {
    if (!unlocked) {
      unlocked = true;
      corner.hidden = false;
      if (!o.reduced) gsap.from(corner, { scale: 0, duration: 0.8, ease: 'back.out(2)' });
    }
    toast('BLUE unlocked. Grab the bottom-right corner and peel the page back.');
  };

  // ↑ ↑ ↑ ↓ ↓ ↓ B L U E
  let pos = 0;
  addEventListener('keydown', (e) => {
    if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    // A fourth ↑ keeps the last three.
    pos = k === CODE[pos] ? pos + 1 : k === 'ArrowUp' ? (pos === 3 ? 3 : 1) : 0;
    if (pos === CODE.length) {
      pos = 0;
      unlock();
    }
  });

  return { unlock, isOpen: () => open };
}
