// The hands-on parts of the page: a chat playground, a permissions switchboard, the phone demo, a keyboard that
// lights up with openbot's shortcuts, and a command palette for the site itself (Ctrl K or /).
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { AGENTS, MASCOT, type Agent, type Perm } from './agents';
import type { Stage } from './stage';
import { $, $$, escape, toast } from './ui';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const fmt = (s: string) =>
  escape(s)
    .replace(/\[(\d)\]/g, '<sup>[$1]</sup>')
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');

// ---------- playground ----------

interface Reply {
  think: string[];
  sources?: [string, string][];
  text: string;
  code?: string;
  memory?: string;
}

const TEAM: Agent[] = [MASCOT, ...AGENTS.filter((a) => a.kind === 'role')];
const MODELS = ['Qwen3 4B', 'Qwen3 8B', 'gpt-oss 20B', 'Qwen3 14B', 'Claude (your key)', 'GPT (your key)'];
const SPEED: Record<string, number> = { 'Qwen3 4B': 92, 'Qwen3 8B': 61, 'gpt-oss 20B': 44, 'Qwen3 14B': 38, 'Claude (your key)': 70, 'GPT (your key)': 80 };

const SUGGEST = ['Should I learn Rust?', '@coder write fizzbuzz in TypeScript', 'Plan a weekend in Lisbon', 'Remember that I like short answers', 'Does my data leave my PC?', 'Tell me a joke'];

function answer(q: string, agent: Agent, search: boolean): Reply {
  const t = q.toLowerCase();
  const rem = q.match(/remember (?:that )?(.+)/i);
  if (rem)
    return {
      think: ['The person asked me to remember something', 'Saving it to my private memory', 'Offering to share it with the team'],
      text: `Saved. I'll keep "${rem[1]!.replace(/[.!]$/, '')}" in ${agent.name}'s memory. Promote it to shared memory and every agent knows it too. You can read, edit or delete it any time under Memory.`,
      memory: rem[1]!.replace(/[.!]$/, ''),
    };
  if (/fizz|code|function|typescript|script|bug/.test(t))
    return {
      think: ['A classic: numbers 1 to 100', 'Multiples of 15 first, so both words print', 'Keep it short and typed'],
      text: 'Here it is. Multiples of both 3 and 5 are checked first, so 15 prints **FizzBuzz**. With the shell switched to "ask", I can run it for you after you say yes.',
      code: `for (let i = 1; i <= 100; i++) {\n  const out = (i % 3 ? '' : 'Fizz') + (i % 5 ? '' : 'Buzz');\n  console.log(out || i);\n}`,
    };
  if (/rust/.test(t))
    return {
      think: ['What does the person build today?', 'Rust pays off for speed and safety', 'Expect a learning curve'],
      sources: search ? [['rust-lang.org', 'The Rust Programming Language'], ['survey.stackoverflow.co', 'Most admired languages'], ['blog.rust-lang.org', 'State of Rust survey']] : undefined,
      text: search
        ? 'If you build tools, servers or anything where speed matters, yes. Developers have named it the language they most admire for years running [2], and the official book is free [1]. Expect a hard first month while the borrow checker teaches you how memory works [3].'
        : 'If you build tools, servers or anything where speed matters, yes. Expect a hard first month while the borrow checker teaches you how memory works. Start with the free Rust Book and one small command-line tool.',
    };
  if (/lisbon|weekend|plan|trip/.test(t))
    return {
      think: ['Two days, walkable, not rushed', 'Group by neighbourhood', 'One sunset spot each day'],
      text: '**Saturday:** Alfama in the morning, tram 28 up to the castle, lunch in Mouraria, sunset at Miradouro da Senhora do Monte.\n**Sunday:** Belém for the monastery and a pastel de nata, LX Factory in the afternoon, dinner in Bairro Alto.\nWant me to hand this to Planner so it turns into a checklist?',
    };
  if (/data|privacy|private|leave|offline|cloud/.test(t))
    return {
      think: ['Which model is answering?', 'Local models never leave this PC', 'Cloud models only with a key the person added'],
      text: 'With a local model, no. The model runs on your graphics card through Ollama, and chats and memories live in one file on your PC. Only when you pick GPT or Claude does a message go to that service, with your own key, straight from your PC.',
    };
  if (/gpu|card|vram|fit|nvidia|ram/.test(t))
    return {
      think: ['Weights plus context cache', 'Compare against the card, then system memory', 'Speed comes from memory bandwidth'],
      text: 'An 8 GB card runs Qwen3 8B comfortably. 16 GB runs gpt-oss 20B. Anything bigger spills into system memory and slows down. Try the "What fits on your card?" checker further down: pick your card and it does the arithmetic.',
    };
  if (/phone|tailscale|laptop|remote/.test(t))
    return {
      think: ['openbot runs on the PC', 'Tailscale makes a private network between your devices', 'Pair once with a code'],
      text: 'Turn on Tailscale on your PC and phone, flip "Use openbot on other devices" in the app, and pair with the code it shows. Your phone then opens openbot over your private tailnet. Nothing is on the open internet. Scroll to "Phone & other PCs" to try it.',
    };
  if (/joke|funny|laugh/.test(t))
    return { think: ['Keep it clean', 'Make it about computers'], text: 'I asked my graphics card for a joke. It said it only does dad jokes in parallel: a thousand at once, none of them funny.' };
  if (/^(hi|hey|hello|yo)\b/.test(t)) return { think: ['A greeting'], text: `Hi! I'm ${agent.name}. ${agent.tagline} Ask me something, or type @ to hand it to another agent.` };
  return {
    think: ['This is the website, so my answers are scripted', 'Still worth a helpful reply', 'Point to what the real app does'],
    text: `Good question. On the website my replies are scripted, but in openbot ${agent.name} answers it with ${agent.model} running on your own PC, and can search the web, read files or use connectors when its permissions allow. Try asking about Rust, code, a trip, privacy or your graphics card.`,
  };
}

export function playground(stage: Stage, reduced: boolean) {
  const root = $('.play');
  const log = $('.play-log', root);
  const input = $<HTMLTextAreaElement>('.play-input', root);
  const form = $<HTMLFormElement>('.play-form', root);
  const agentsBox = $('.play-agents', root);
  const thinkBtn = $<HTMLButtonElement>('[data-play-think]', root);
  const searchBtn = $<HTMLButtonElement>('[data-play-search]', root);
  const modelSel = $<HTMLSelectElement>('[data-play-model]', root);
  const avatar = $('.play-avatar', root);
  const memBox = $('.play-mem', root);
  const stat = $('[data-play-stat]', root);
  const sugg = $('.play-suggest', root);
  const mention = $('.play-mention', root);
  let agent = TEAM[0]!;
  let busy = false;
  let think = true;
  let search = false;

  modelSel.innerHTML = MODELS.map((m) => `<option ${m === 'Qwen3 8B' ? 'selected' : ''}>${m}</option>`).join('');
  agentsBox.innerHTML = TEAM.map(
    (a) => `<button type="button" role="tab" data-id="${a.id}" aria-selected="${a === agent}" style="--c:${a.look.eyes}"><i></i><b>${escape(a.name)}</b><small>${escape(a.model)}</small></button>`,
  ).join('');
  sugg.innerHTML = SUGGEST.map((s) => `<button type="button" class="chip-dark">${escape(s)}</button>`).join('');

  const setAgent = (a: Agent, hello = true) => {
    agent = a;
    $$('button', agentsBox).forEach((b) => b.setAttribute('aria-selected', String(b.dataset.id === a.id)));
    stage.setLook(avatar, a.look);
    $('[data-play-name]', root).textContent = a.name;
    $('[data-play-job]', root).textContent = a.job;
    const m = MODELS.find((x) => x.startsWith(a.model));
    if (m) modelSel.value = m;
    if (hello && !reduced) stage.hello(avatar, 'wink');
  };
  stage.add(avatar, agent.look);
  setAgent(agent, false);
  agentsBox.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    const a = TEAM.find((x) => x.id === b?.dataset.id);
    if (a && a !== agent) setAgent(a);
  });
  const toggle = (btn: HTMLButtonElement, v: boolean) => btn.setAttribute('aria-pressed', String(v));
  toggle(thinkBtn, think);
  toggle(searchBtn, search);
  thinkBtn.addEventListener('click', () => toggle(thinkBtn, (think = !think)));
  searchBtn.addEventListener('click', () => toggle(searchBtn, (search = !search)));

  // @ opens a small list of agents, like the app.
  const showMention = () => {
    const m = input.value.match(/(?:^|\s)@(\w*)$/);
    if (!m) return void (mention.hidden = true);
    const hits = TEAM.filter((a) => a.id.startsWith(m[1]!.toLowerCase()));
    mention.hidden = !hits.length;
    mention.innerHTML = hits.map((a) => `<button type="button" data-id="${a.id}" style="--c:${a.look.eyes}"><i></i>@${a.id}<small>${escape(a.tagline)}</small></button>`).join('');
  };
  input.addEventListener('input', showMention);
  mention.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!b) return;
    input.value = input.value.replace(/@(\w*)$/, `@${b.dataset.id} `);
    mention.hidden = true;
    input.focus();
  });

  const bubble = (cls: string, html: string) => {
    const el = document.createElement('div');
    el.className = cls;
    el.innerHTML = html;
    log.append(el);
    log.scrollTop = log.scrollHeight;
    if (!reduced) gsap.from(el, { y: 14, opacity: 0, duration: 0.45, ease: 'expo.out' });
    return el;
  };

  const send = async (raw: string) => {
    const text = raw.trim();
    if (!text || busy) return;
    busy = true;
    root.classList.add('is-busy');
    mention.hidden = true;
    input.value = '';
    const m = text.match(/^@(\w+)\s*/);
    const to = m && TEAM.find((a) => a.id === m[1]!.toLowerCase());
    if (to && to !== agent) setAgent(to);
    bubble('pl-user', escape(text));
    const r = answer(m ? text.slice(m[0].length) : text, agent, search);
    const turn = bubble('pl-bot', `<p class="pl-who" style="--c:${agent.look.eyes}"><i></i>${escape(agent.name)} · ${escape(modelSel.value)}</p>`);
    const t0 = performance.now();
    if (think) {
      const box = document.createElement('details');
      box.className = 'pl-think is-thinking';
      box.open = true;
      box.innerHTML = '<summary><span class="dot"></span><span>Thinking</span></summary><ol></ol>';
      turn.append(box);
      for (const s of r.think) {
        await sleep(reduced ? 0 : 520);
        $('ol', box).insertAdjacentHTML('beforeend', `<li>${escape(s)}</li>`);
        log.scrollTop = log.scrollHeight;
      }
      box.classList.remove('is-thinking');
      $('summary span:last-child', box).textContent = `Thought for ${((performance.now() - t0) / 1000).toFixed(1)}s · ${r.think.length} steps`;
      box.open = false;
    }
    if (search && !r.memory) {
      const src = r.sources ?? [
        ['ollama.com', 'Ollama library'],
        ['github.com/gkson-lab', 'openbot README'],
      ];
      const row = document.createElement('div');
      row.className = 'pl-sources';
      turn.append(row);
      for (const [i, [host, title]] of src.entries()) {
        await sleep(reduced ? 0 : 260);
        row.insertAdjacentHTML('beforeend', `<span><b>[${i + 1}]</b> ${escape(host)}<small>${escape(title)}</small></span>`);
      }
    }
    const p = document.createElement('p');
    p.className = 'pl-text';
    turn.append(p);
    const words = r.text.split(/(\s+)/);
    const speed = SPEED[modelSel.value] ?? 60;
    let n = 0;
    for (let i = 0; i < words.length; i++) {
      if (!reduced && words[i]!.trim()) await sleep(1000 / (speed / 1.3));
      n += words[i]!.trim() ? 1 : 0;
      p.innerHTML = fmt(words.slice(0, i + 1).join('')).replace(/\n/g, '<br>');
      stat.textContent = `${Math.round(n * 1.3)} tokens · ${speed} tok/s`;
      log.scrollTop = log.scrollHeight;
    }
    if (r.code) {
      turn.insertAdjacentHTML('beforeend', `<pre class="pl-code"><span>typescript</span><button type="button" data-copy>Copy</button><code>${escape(r.code)}</code></pre>`);
      log.scrollTop = log.scrollHeight;
    }
    if (r.memory) {
      memBox.insertAdjacentHTML('afterbegin', `<li style="--c:${agent.look.eyes}"><i></i>${escape(r.memory)}<button type="button" data-share>Share</button></li>`);
      if (!reduced) gsap.from(memBox.firstElementChild, { scale: 0.6, opacity: 0, duration: 0.6, ease: 'back.out(2)' });
    }
    if (!reduced) stage.hello(avatar, Math.random() < 0.5 ? 'wink' : 'wave');
    busy = false;
    root.classList.remove('is-busy');
  };

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    void send(input.value);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void send(input.value);
    }
  });
  sugg.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (b) void send(b.textContent ?? '');
  });
  root.addEventListener('click', (e) => {
    const el = e.target as HTMLElement;
    if (el.matches('[data-copy]')) {
      void navigator.clipboard?.writeText(el.parentElement!.querySelector('code')!.textContent ?? '');
      el.textContent = 'Copied';
    }
    if (el.matches('[data-share]')) {
      el.closest('li')!.classList.add('is-shared');
      el.textContent = 'Shared';
      toast('Shared memory: every agent knows it now.');
    }
    if (el.matches('[data-play-clear]')) {
      log.innerHTML = '';
      stat.textContent = 'New chat';
    }
  });

  return { ask: (q: string) => void send(q) };
}

// ---------- permissions switchboard ----------

interface Step {
  perm: keyof Agent['permissions'];
  doing: string;
  done: string;
  denied: string;
}
const TASK: Step[] = [
  { perm: 'files', doing: 'Read src/app.ts', done: 'Read 212 lines of src/app.ts', denied: 'Can’t read files. Asked you to paste the code instead.' },
  { perm: 'web', doing: 'Search the web: “vite 8 breaking changes”', done: 'Read 4 pages, kept 2 sources', denied: 'No web. Answered from what the model already knows, and said so.' },
  { perm: 'shell', doing: 'Run: npm test', done: '48 tests passed, 1 failed (date format)', denied: 'Didn’t run anything. Wrote the command for you to run.' },
  { perm: 'files', doing: 'Edit src/date.ts (3 lines)', done: 'Fixed the date format; tests pass', denied: 'Left the file alone. Showed the change as a diff.' },
  { perm: 'connectors', doing: 'Post to Slack #dev', done: 'Posted a two-line summary to #dev', denied: 'Didn’t post. The summary is in the chat for you to copy.' },
  { perm: 'memory', doing: 'Save memory: “this project uses Vite 8”', done: 'Saved to Coder’s private memory', denied: 'Remembered nothing.' },
];
const PERM_LABEL: Record<keyof Agent['permissions'], string> = { files: 'Your files', web: 'The web', shell: 'Commands', connectors: 'Connectors', memory: 'Memory' };

export function switchboard(reduced: boolean) {
  const root = $('.board');
  const sw = $('.board-switches', root);
  const out = $('.board-log', root);
  const runBtn = $<HTMLButtonElement>('[data-board-run]', root);
  const perms: Record<keyof Agent['permissions'], Perm> = { files: 'allow', web: 'allow', shell: 'ask', connectors: 'ask', memory: 'allow' };
  let running = false;

  const render = () => {
    sw.innerHTML = (Object.keys(PERM_LABEL) as (keyof Agent['permissions'])[])
      .map(
        (k) =>
          `<div class="bsw"><span>${PERM_LABEL[k]}</span><div class="bsw-seg" data-k="${k}" data-v="${perms[k]}">${(['allow', 'ask', 'deny'] as Perm[])
            .map((v) => `<button type="button" data-v="${v}" aria-pressed="${perms[k] === v}">${v}</button>`)
            .join('')}</div></div>`,
      )
      .join('');
  };
  render();
  sw.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    const seg = b?.closest<HTMLElement>('.bsw-seg');
    if (!b || !seg) return;
    perms[seg.dataset.k as keyof Agent['permissions']] = b.dataset.v as Perm;
    render();
  });

  const ask = (step: Step, li: HTMLElement) =>
    new Promise<boolean>((resolve) => {
      li.insertAdjacentHTML(
        'beforeend',
        `<div class="board-ask"><p>Coder wants to: <b>${escape(step.doing)}</b></p><div><button type="button" class="b-yes">Allow once</button><button type="button" class="b-no">Deny</button></div></div>`,
      );
      const box = $('.board-ask', li);
      if (!reduced) gsap.from(box, { y: 10, opacity: 0, duration: 0.4, ease: 'back.out(2)' });
      box.addEventListener('click', (e) => {
        const t = e.target as HTMLElement;
        if (!t.matches('button')) return;
        box.remove();
        resolve(t.classList.contains('b-yes'));
      });
    });

  runBtn.addEventListener('click', async () => {
    if (running) return;
    running = true;
    runBtn.disabled = true;
    out.innerHTML = '';
    let done = 0;
    let blocked = 0;
    for (const step of TASK) {
      const li = document.createElement('li');
      li.innerHTML = `<span class="bl-state">…</span><div><b>${escape(step.doing)}</b><small>${PERM_LABEL[step.perm]}: ${perms[step.perm]}</small></div>`;
      out.append(li);
      if (!reduced) gsap.from(li, { x: -16, opacity: 0, duration: 0.4, ease: 'expo.out' });
      await sleep(reduced ? 0 : 450);
      const p = perms[step.perm];
      const ok = p === 'allow' ? true : p === 'deny' ? false : await ask(step, li);
      li.dataset.r = ok ? 'ok' : 'no';
      $('.bl-state', li).textContent = ok ? '✓' : '✕';
      $('small', li).textContent = ok ? step.done : step.denied;
      ok ? done++ : blocked++;
      await sleep(reduced ? 0 : 250);
    }
    out.insertAdjacentHTML('beforeend', `<li class="bl-sum"><b>Finished.</b> ${done} done, ${blocked} blocked. Every step was checked against Coder’s switches before it ran.</li>`);
    running = false;
    runBtn.disabled = false;
    runBtn.querySelector('span')!.textContent = 'Run it again';
  });
}

// ---------- phone & other PCs ----------

export function phone(reduced: boolean) {
  const root = $('.phone');
  const sw = $<HTMLButtonElement>('[data-phone-switch]', root);
  const screen = $('.ph-screen', root);
  const pcLog = $('.ph-pc-log', root);
  const code = String(Math.floor(100000 + Math.random() * 900000)).replace(/(\d{3})(\d{3})/, '$1 $2');
  let on = false;
  let paired = false;

  const steps = $$('.ph-steps li', root);
  const mark = (n: number) => steps.forEach((s, i) => s.classList.toggle('is-done', i < n));
  const lock = () => {
    screen.innerHTML = `<div class="ph-lock"><p class="ph-time">9:41</p><p>Open openbot on your PC and turn on<br><b>Use openbot on other devices</b>.</p></div>`;
  };
  const pair = () => {
    screen.innerHTML = `<div class="ph-pair"><p class="ph-mini">openbot · over your tailnet</p><h4>Pair this phone</h4><p>Type the code shown on your PC.</p><div class="ph-code" data-code>${code
      .split('')
      .map((c) => (c === ' ' ? '<i></i>' : '<span></span>'))
      .join('')}</div><button type="button" class="ph-btn" data-pair>Type the code</button></div>`;
  };
  const chat = () => {
    screen.innerHTML = `<div class="ph-chat"><p class="ph-mini">openbot · desktop-pc · Qwen3 8B</p><div class="ph-msgs"></div><div class="ph-quick"><button type="button">What's on my calendar?</button><button type="button">Summarise my last chat</button><button type="button">Is my PC busy?</button></div></div>`;
  };
  lock();

  sw.addEventListener('click', () => {
    on = !on;
    sw.setAttribute('aria-checked', String(on));
    root.classList.toggle('is-on', on);
    $('[data-pc-code]', root).textContent = on ? code : '— — —';
    $('[data-pc-addr]', root).textContent = on ? 'https://desktop-pc.tail1234.ts.net' : 'Off';
    mark(on ? 2 : 1);
    if (!on) {
      paired = false;
      lock();
      pcLog.innerHTML = '';
    } else pair();
  });

  root.addEventListener('click', async (e) => {
    const t = e.target as HTMLElement;
    if (t.matches('[data-pair]')) {
      t.remove();
      const cells = $$('[data-code] span', root);
      const digits = code.replace(' ', '').split('');
      for (const [i, c] of cells.entries()) {
        await sleep(reduced ? 0 : 160);
        c.textContent = digits[i]!;
      }
      await sleep(reduced ? 0 : 400);
      paired = true;
      mark(3);
      chat();
      pcLog.insertAdjacentHTML('beforeend', '<li>iPhone paired · just now</li>');
    }
    if (paired && t.closest('.ph-quick button')) {
      const q = t.textContent ?? '';
      const A: Record<string, string> = {
        "What's on my calendar?": 'Two things today: design review at 2 pm and a dentist at 5:30.',
        'Summarise my last chat': 'You asked Coder to fix a date bug; it found it in src/date.ts and the tests pass.',
        'Is my PC busy?': 'Not really. Qwen3 8B is loaded and the graphics card is at 4%.',
      };
      const msgs = $('.ph-msgs', root);
      msgs.insertAdjacentHTML('beforeend', `<p class="ph-u">${escape(q)}</p>`);
      pcLog.insertAdjacentHTML('beforeend', `<li>Phone asked: ${escape(q)}</li>`);
      await sleep(reduced ? 0 : 600);
      msgs.insertAdjacentHTML('beforeend', `<p class="ph-b">${escape(A[q] ?? 'Done.')}</p>`);
      msgs.scrollTop = msgs.scrollHeight;
    }
  });
}

// ---------- the shortcut keyboard ----------

const SHORTCUTS: [string[], string][] = [
  [['Ctrl', 'K'], 'Command palette'],
  [['Ctrl', 'N'], 'New chat'],
  [['Ctrl', 'Shift', 'F'], 'Search all chats'],
  [['Ctrl', 'B'], 'Fold the chat list'],
  [['Ctrl', '.'], 'Side panel'],
  [['Ctrl', '/'], 'Shortcuts sheet'],
  [['Esc'], 'Stop the answer'],
  [['Alt', '↑'], 'Previous chat'],
  [['Ctrl', 'Shift', 'C'], 'Copy the last answer'],
  [['Ctrl', 'Shift', 'P'], 'Pin the chat'],
];
const ROWS = [
  ['Esc', '1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
  ['Tab', 'Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
  ['Caps', 'A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
  ['Shift', 'Z', 'X', 'C', 'V', 'B', 'N', 'M', '.', '/', '↑'],
  ['Ctrl', 'Alt', 'Space'],
];

export function keyboard(reduced: boolean) {
  const root = $('.keys');
  const kb = $('.kb', root);
  const list = $('.keys-list', root);
  const said = $('[data-keys-said]', root);
  kb.innerHTML = ROWS.map((r) => `<div class="kb-row">${r.map((k) => `<span class="kb-key" data-k="${k}" data-w="${k.length > 1 && k !== '↑' ? 'wide' : ''}">${k}</span>`).join('')}</div>`).join('');
  list.innerHTML = SHORTCUTS.map(([keys, what], i) => `<li><button type="button" data-i="${i}">${keys.map((k) => `<kbd>${k}</kbd>`).join('')}<span>${what}</span></button></li>`).join('');

  const press = (keys: string[], what: string | null) => {
    $$('.kb-key', kb).forEach((k) => k.classList.toggle('is-down', keys.includes(k.dataset.k!)));
    $$('button', list).forEach((b) => b.classList.toggle('is-on', SHORTCUTS[Number(b.dataset.i)]![1] === what));
    said.textContent = what ? `${keys.join(' ')} → ${what}` : keys.join(' ');
    if (what && !reduced) gsap.fromTo(said, { y: 10, opacity: 0 }, { y: 0, opacity: 1, duration: 0.4, ease: 'expo.out' });
  };
  const release = () => setTimeout(() => $$('.kb-key', kb).forEach((k) => k.classList.remove('is-down')), 260);
  list.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!b) return;
    const [keys, what] = SHORTCUTS[Number(b.dataset.i)]!;
    press(keys, what);
    release();
  });

  // Real keys light up while the section is on screen. Nothing is blocked except what the page uses itself.
  let visible = false;
  ScrollTrigger.create({ trigger: root, start: 'top bottom', end: 'bottom top', onToggle: (s) => (visible = s.isActive) });
  const name = (e: KeyboardEvent) => {
    const map: Record<string, string> = { Escape: 'Esc', ArrowUp: '↑', ' ': 'Space', Control: 'Ctrl', Meta: 'Ctrl', Shift: 'Shift', Alt: 'Alt', Tab: 'Tab', CapsLock: 'Caps' };
    return map[e.key] ?? e.key.toUpperCase();
  };
  addEventListener('keydown', (e) => {
    if (!visible || (e.target as HTMLElement).closest('input, textarea, select')) return;
    const keys = [e.ctrlKey || e.metaKey ? 'Ctrl' : '', e.shiftKey ? 'Shift' : '', e.altKey ? 'Alt' : '', name(e)].filter((k, i, a) => k && a.indexOf(k) === i);
    const hit = SHORTCUTS.find(([ks]) => ks.length === keys.length && ks.every((k) => keys.includes(k)));
    press(keys, hit?.[1] ?? null);
  });
  addEventListener('keyup', () => visible && release());
}

// ---------- the site's own command palette ----------

interface Cmd {
  label: string;
  hint: string;
  run: () => void;
}

export function sitePalette(go: (sel: string) => void, extra: Cmd[]) {
  const el = document.createElement('div');
  el.className = 'spal';
  el.hidden = true;
  el.innerHTML = `<div class="spal-box" role="dialog" aria-label="Jump to"><input class="spal-input" placeholder="Jump to a section or do something…" aria-label="Search" /><ul class="spal-list" role="listbox"></ul><p class="spal-foot"><kbd>↑</kbd><kbd>↓</kbd> move <kbd>Enter</kbd> go <kbd>Esc</kbd> close</p></div>`;
  document.body.append(el);
  const input = $<HTMLInputElement>('.spal-input', el);
  const list = $('.spal-list', el);
  const sections: Cmd[] = $$<HTMLElement>('main#main > section[id]').map((s) => ({
    label: s.querySelector('h2')?.textContent?.trim() || s.getAttribute('aria-label') || s.id,
    hint: s.querySelector('.label')?.textContent?.replace(/^\(\d+\)\s*/, '') ?? 'Section',
    run: () => go(`#${s.id}`),
  }));
  const all = [...extra, ...sections];
  let hits = all;
  let at = 0;
  const score = (q: string, s: string) => {
    let i = 0;
    for (const c of s.toLowerCase()) if (c === q[i]) i++;
    return i === q.length;
  };
  const render = () => {
    const q = input.value.trim().toLowerCase();
    hits = q ? all.filter((c) => score(q, `${c.label} ${c.hint}`)) : all;
    at = Math.min(at, Math.max(0, hits.length - 1));
    list.innerHTML = hits.length
      ? hits.map((c, i) => `<li role="option" aria-selected="${i === at}" data-i="${i}"><b>${escape(c.label)}</b><small>${escape(c.hint)}</small></li>`).join('')
      : '<li class="spal-none">Nothing matches. Try “agents” or “download”.</li>';
  };
  const open = () => {
    el.hidden = false;
    input.value = '';
    at = 0;
    render();
    input.focus();
    gsap.fromTo('.spal-box', { y: 8, opacity: 0 }, { y: 0, opacity: 1, duration: 0.3, ease: 'expo.out' });
  };
  const close = () => {
    el.hidden = true;
    input.blur();
  };
  const pick = (i: number) => {
    const c = hits[i];
    if (!c) return;
    close();
    c.run();
  };
  input.addEventListener('input', () => ((at = 0), render()));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') (at = Math.min(hits.length - 1, at + 1)), render(), e.preventDefault();
    else if (e.key === 'ArrowUp') (at = Math.max(0, at - 1)), render(), e.preventDefault();
    else if (e.key === 'Enter') pick(at);
    else if (e.key === 'Escape') close();
  });
  list.addEventListener('click', (e) => {
    const li = (e.target as HTMLElement).closest<HTMLElement>('li[data-i]');
    if (li) pick(Number(li.dataset.i));
  });
  el.addEventListener('click', (e) => e.target === el && close());
  addEventListener('keydown', (e) => {
    const typing = (e.target as HTMLElement).closest('input, textarea, select, [contenteditable]');
    if ((e.key === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !typing && el.hidden)) {
      e.preventDefault();
      el.hidden ? open() : close();
    }
  });
  return { open };
}
