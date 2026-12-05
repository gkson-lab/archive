import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { AGENTS, MASCOT, SECRET, type Agent, type Finish, type Gear, type Look, type Perm } from './agents';
import { CONNECTORS } from './connectors';
import { CONTEXT, fit, GPUS, MODELS, WHERE_LABEL } from './fit';
import type { Stage } from './stage';
import { $, $$, escape, toast } from './ui';

const KIND: Record<Agent['kind'], string> = { mascot: 'Default', role: 'Role', persona: 'Personality', core: 'Memory', secret: 'Secret' };

// ---------- hall of fame ----------

export function hall(stage: Stage, open: (id: string) => void, reduced: boolean, secret: () => boolean, scrollToY: (y: number, immediate?: boolean) => void) {
  const section = $('.hall');
  const rail = $('.hall-rail');
  const track = $('.hall-track');
  let tween: gsap.core.Tween | null = null;
  const mm = gsap.matchMedia();

  const render = () => {
    const list = secret() ? [...AGENTS, SECRET] : AGENTS;
    track.innerHTML =
      list
        .map(
          (a) => `<li class="card" style="--c:${a.look.eyes}" tabindex="0" role="link" aria-label="Open ${escape(a.name)}" data-open="${a.id}">
        <span class="card-no" aria-hidden="true">${a.no}</span>
        <span class="card-kind">${KIND[a.kind]} · No. ${a.no}</span>
        <div class="card-bot" data-bot="${a.id}" data-cursor="Open"></div>
        <h3 class="card-name">${escape(a.name)}</h3>
        <p class="card-tag">${escape(a.tagline)}</p>
        <div class="card-meta"><span class="pill">${escape(a.model)}</span><span class="pill">${escape(a.persona)}</span></div>
      </li>`,
        )
        .join('') +
      `<li class="card card-new" tabindex="0" role="link" data-goto="#build" data-cursor="Build">
        <span class="card-plus" aria-hidden="true">+</span>
        <div><h3 class="card-name">Build your own</h3><p>Pick a job, gear, colours, a model and its permissions.</p></div>
      </li>`;
    $('[data-hall-count]').textContent = `${list.length} agents`;
    stage.scan();
    for (const card of $$('.card', track)) {
      const bot = $('.card-bot', card);
      card.addEventListener('pointerenter', () => bot && stage.hello(bot, 'wink'));
    }
  };
  render();

  // Click (not after a drag) or Enter opens the agent.
  let dragged = false;
  track.addEventListener('click', (e) => {
    if (dragged) return;
    const card = (e.target as HTMLElement).closest<HTMLElement>('.card');
    if (!card) return;
    if (card.dataset.open) open(card.dataset.open);
    else if (card.dataset.goto) {
      const target = document.querySelector<HTMLElement>(card.dataset.goto);
      if (target) scrollToY(target.getBoundingClientRect().top + scrollY);
    }
  });
  track.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') (e.target as HTMLElement).closest<HTMLElement>('.card')?.click();
  });

  // Desktop: the section pins and the cards slide sideways as you scroll down. Phones: a swipeable row.
  mm.add('(min-width: 861px)', () => {
    if (reduced) return;
    const distance = () => Math.max(0, track.scrollWidth - rail.clientWidth);
    tween = gsap.to(track, {
      x: () => -distance(),
      ease: 'none',
      scrollTrigger: { trigger: section, pin: true, start: 'top top', end: () => `+=${distance()}`, scrub: 0.7, invalidateOnRefresh: true, anticipatePin: 1 },
    });
    return () => {
      tween = null;
    };
  });

  // Drag also works on desktop: it scrubs the page scroll that drives the row.
  let startX = 0;
  let startScroll = 0;
  track.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') return;
    dragged = false;
    startX = e.clientX;
    startScroll = scrollY;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (Math.abs(dx) > 6) dragged = true;
      if (tween) scrollToY(startScroll - dx * 1.4, true);
      else rail.scrollLeft -= ev.movementX;
    };
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      setTimeout(() => (dragged = false), 0);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  });

  return { render };
}

// ---------- build your agent ----------

const JOBS = ['coder', 'planner', 'researcher', 'writer', 'tutor'];
const GEAR: [Gear, string][] = [
  ['antenna', 'Antenna'],
  ['headset', 'Headset'],
  ['hardhat', 'Hard hat'],
  ['monocle', 'Monocle'],
  ['beret', 'Beret'],
  ['partyhat', 'Party hat'],
  ['gradcap', 'Grad cap'],
  ['crown', 'Crown'],
];
const FINISHES: [Finish, string][] = [
  ['gloss', 'Gloss'],
  ['porcelain', 'Porcelain'],
  ['chrome', 'Chrome'],
  ['matte', 'Matte'],
  ['satin', 'Satin'],
  ['glitter', 'Glitter'],
  ['disco', 'Disco'],
  ['gold', 'Gold'],
];
const BODIES = ['#ff8000', '#050505', '#ffffff', '#c9ccd2', '#2c5cff', '#ff6a2c', '#ff4fae', '#2f6b4c', '#7b3fe4', '#d4a843'];
const EYES = ['#ff8a1f', '#3fd7ff', '#ffb547', '#ff8a7a', '#ffffff', '#ffe27a', '#b98cff', '#ff2a2a'];
const PERSONAS = ['Default', 'Fun', 'Tutor', 'Concise'];
const MODEL_IDS: Record<string, string> = {
  'Qwen3 4B': 'qwen3:4b-instruct',
  'Qwen3 8B': 'qwen3:8b',
  'gpt-oss 20B': 'gpt-oss:20b',
  'Qwen3 14B': 'qwen3:14b',
  'Claude (key)': 'anthropic',
  'GPT (key)': 'openai',
};
const PERMS: [keyof Agent['permissions'], string][] = [
  ['web', 'Search and read the web'],
  ['files', 'Read and write your files'],
  ['shell', 'Run commands'],
  ['connectors', 'Use connectors'],
  ['memory', 'Save memories'],
];

interface Draft {
  name: string;
  job: string;
  look: Look;
  persona: string;
  model: string;
  permissions: Agent['permissions'];
}

export function builder(stage: Stage, reduced: boolean) {
  const form = $<HTMLFormElement>('.build-form');
  const preview = $('.build-bot');
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(Math.random() * xs.length)]!;

  const fromAgent = (a: Agent, name = 'Scout'): Draft => ({
    name,
    job: a.id,
    look: { ...a.look, accent: a.look.accent },
    persona: PERSONAS.includes(a.persona) ? a.persona : 'Default',
    model: Object.keys(MODEL_IDS).find((k) => k.startsWith(a.model)) ?? 'Qwen3 8B',
    permissions: { ...a.permissions },
  });
  let d: Draft = fromAgent(AGENTS[2]!);
  d.look = { body: '#ffffff', eyes: '#ff8a1f', accent: '#000000', finish: 'gloss', gear: 'antenna' };

  const chips = (group: string, items: [string, string][], current: () => string, set: (v: string) => void) => {
    const box = $(`[data-group="${group}"]`, form);
    box.innerHTML = items.map(([v, label]) => `<button type="button" class="chip" data-v="${v}" aria-pressed="false">${escape(label)}</button>`).join('');
    box.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
      if (!b) return;
      set(b.dataset.v!);
      update(true);
    });
    return () => $$<HTMLButtonElement>('button', box).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === current())));
  };
  const swatches = (group: string, colors: string[], current: () => string, set: (v: string) => void) => {
    const box = $(`[data-group="${group}"]`, form);
    box.innerHTML = colors.map((c) => `<button type="button" class="swatch" style="--s:${c}" data-v="${c}" aria-label="${c}" aria-pressed="false"></button>`).join('');
    box.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
      if (!b) return;
      set(b.dataset.v!);
      update(true);
    });
    return () => $$<HTMLButtonElement>('button', box).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === current())));
  };

  const syncers = [
    chips(
      'job',
      [...JOBS.map((id) => [id, AGENTS.find((a) => a.id === id)!.name] as [string, string]), ['custom', 'Custom']],
      () => d.job,
      (v) => {
        const a = AGENTS.find((x) => x.id === v);
        if (a) d = { ...fromAgent(a, d.name), look: { ...a.look } };
        else d.job = 'custom';
      },
    ),
    chips('gear', GEAR, () => d.look.gear, (v) => (d.look.gear = v as Gear)),
    chips('finish', FINISHES, () => d.look.finish, (v) => (d.look.finish = v as Finish)),
    swatches('body', BODIES, () => d.look.body, (v) => (d.look.body = v)),
    swatches('eyes', EYES, () => d.look.eyes, (v) => ((d.look.eyes = v), (d.look.accent = v))),
    chips('persona', PERSONAS.map((p) => [p, p]), () => d.persona, (v) => (d.persona = v)),
    chips('model', Object.keys(MODEL_IDS).map((m) => [m, m]), () => d.model, (v) => (d.model = v)),
  ];

  // Permissions: allow / ask / deny, with a sliding thumb.
  const permBox = $('[data-group="perms"]', form);
  permBox.innerHTML = PERMS.map(
    ([k, label]) => `<div class="perm"><span class="perm-name">${label}</span><div class="seg" data-k="${k}" role="group" aria-label="${label}"><span class="seg-thumb"></span>${(['allow', 'ask', 'deny'] as Perm[])
      .map((v) => `<button type="button" data-v="${v}" aria-pressed="false">${v}</button>`)
      .join('')}</div></div>`,
  ).join('');
  permBox.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    const seg = b?.closest<HTMLElement>('.seg');
    if (!b || !seg) return;
    d.permissions[seg.dataset.k as keyof Agent['permissions']] = b.dataset.v as Perm;
    update(false);
  });
  const syncPerms = () => {
    for (const seg of $$('.seg', permBox)) {
      const v = d.permissions[seg.dataset.k as keyof Agent['permissions']];
      seg.dataset.v = v;
      let active: HTMLButtonElement | null = null;
      for (const b of $$<HTMLButtonElement>('button', seg)) {
        b.setAttribute('aria-pressed', String(b.dataset.v === v));
        if (b.dataset.v === v) active = b;
      }
      const thumb = $('.seg-thumb', seg);
      if (active) {
        thumb.style.left = `${active.offsetLeft}px`;
        thumb.style.width = `${active.offsetWidth}px`;
      }
    }
  };

  const nameInput = $<HTMLInputElement>('input[name="name"]', form);
  nameInput.addEventListener('input', () => {
    d.name = nameInput.value.trim() || 'Scout';
    update(false);
  });

  const number = () => String((d.name.split('').reduce((h, c) => h * 31 + c.charCodeAt(0), 7) % 89) + 10);
  const update = (hello: boolean) => {
    syncers.forEach((s) => s());
    syncPerms();
    nameInput.value = d.name;
    stage.setLook(preview, d.look);
    $('[data-build-name]').textContent = d.name;
    $('[data-build-sub]').textContent = `No. ${number()} · ${d.model} · ${d.persona}`;
    if (hello && !reduced) stage.hello(preview, Math.random() < 0.5 ? 'wink' : 'wave');
  };

  stage.add(preview, d.look);
  update(false);
  addEventListener('resize', syncPerms);

  $('[data-shuffle]').addEventListener('click', () => {
    d.look = { body: pick(BODIES), eyes: pick(EYES), accent: '', finish: pick(FINISHES)[0], gear: pick(GEAR)[0] };
    d.look.accent = d.look.eyes;
    d.persona = pick(PERSONAS);
    d.model = pick(Object.keys(MODEL_IDS));
    d.job = 'custom';
    d.name = pick(['Scout', 'Pixel', 'Juno', 'Biscuit', 'Atlas', 'Nova', 'Sprocket', 'Echo', 'Mochi', 'Bolt']);
    update(true);
  });

  $('[data-export]').addEventListener('click', () => {
    const id = d.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'agent';
    const job = AGENTS.find((a) => a.id === d.job)?.job ?? 'Describe what this agent does.';
    const yaml = [
      '# An openbot role. In openbot: Agents, Import.',
      `id: ${id}`,
      `name: ${JSON.stringify(d.name)}`,
      `number: ${number()}`,
      `job: ${JSON.stringify(job)}`,
      `model: ${MODEL_IDS[d.model]}`,
      `persona: ${d.persona.toLowerCase()}`,
      'look:',
      `  body: "${d.look.body}"`,
      `  eyes: "${d.look.eyes}"`,
      `  accent: "${d.look.accent}"`,
      `  finish: ${d.look.finish}`,
      `  gear: ${d.look.gear}`,
      'permissions:',
      ...PERMS.map(([k]) => `  ${k}: ${d.permissions[k]}`),
      'memory: private  # this agent keeps its own memory and reads the shared one',
      '',
    ].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([yaml], { type: 'text/yaml' }));
    a.download = `${id}.role.yaml`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast(`${d.name} saved as ${id}.role.yaml`);
    stage.hello(preview, 'wave');
  });

  return {
    /** Starts the builder from an agent (the agent page's "Build one like this"). */
    load(a: Agent) {
      d = fromAgent(a, `${a.name} 2`);
      update(true);
    },
  };
}

// ---------- shared memory ----------

export function memory(stage: Stage, reduced: boolean) {
  const orbit = $('.memory-orbit');
  const svg = $<SVGSVGElement>('.memory-lines');
  const team = AGENTS.filter((a) => a.kind === 'role' || a.kind === 'persona');
  const R = 39;
  const paths: SVGPathElement[] = [];
  const dots: SVGCircleElement[] = [];
  team.forEach((a, i) => {
    const ang = (i / team.length) * Math.PI * 2 - Math.PI / 2;
    const x = 50 + Math.cos(ang) * R;
    const y = 50 + Math.sin(ang) * R;
    const bot = document.createElement('div');
    bot.className = 'orbit-bot';
    bot.dataset.bot = a.id;
    bot.style.left = `${x}%`;
    bot.style.top = `${y}%`;
    orbit.append(bot);
    const notes = document.createElement('div');
    notes.className = 'orbit-notes';
    notes.style.left = `${x}%`;
    notes.style.top = `${y + (y > 50 ? 10 : -20)}%`;
    notes.innerHTML = a.memories
      .slice(0, 2)
      .map((m) => `<span>${escape(m)}</span>`)
      .join('');
    orbit.append(notes);
    // A curved line from the agent to the shared core.
    const sx = (x - 50) * 10;
    const sy = (y - 50) * 10;
    const cx = sx * 0.45 + sy * 0.25;
    const cy = sy * 0.45 - sx * 0.25;
    const ex = sx * 0.2;
    const ey = sy * 0.2;
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', `M${sx * 0.82},${sy * 0.82} Q${cx},${cy} ${ex},${ey}`);
    p.setAttribute('stroke', a.look.eyes);
    p.setAttribute('opacity', '0.75');
    svg.append(p);
    const len = p.getTotalLength();
    p.style.strokeDasharray = `${len}`;
    p.style.strokeDashoffset = reduced ? '0' : `${len}`;
    const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    c.setAttribute('r', '7');
    c.setAttribute('fill', a.look.eyes);
    c.style.color = a.look.eyes;
    c.setAttribute('opacity', '0');
    svg.append(c);
    paths.push(p);
    dots.push(c);
  });
  stage.scan();
  if (reduced) {
    $$('.orbit-notes span:first-child').forEach((s) => s.classList.add('is-shared'));
    return;
  }
  const travel = { t: 0 };
  const tl = gsap.timeline({ defaults: { ease: 'none' } });
  tl.to(paths, { strokeDashoffset: 0, duration: 1, stagger: 0.12 })
    .to(dots, { opacity: 1, duration: 0.1 }, '<0.4')
    .to(
      travel,
      {
        t: 1,
        duration: 1.2,
        onUpdate: () => {
          dots.forEach((d, i) => {
            const p = paths[i]!;
            const pt = p.getPointAtLength(p.getTotalLength() * travel.t);
            d.setAttribute('cx', String(pt.x));
            d.setAttribute('cy', String(pt.y));
          });
        },
      },
      '<',
    )
    .to(dots, { opacity: 0, duration: 0.15 }, '>-0.1')
    .to(orbit, { '--glow': 0.55, duration: 0.6 }, '<');
  // Pinned and scrubbed on desktop; played once on phones.
  const mm = gsap.matchMedia();
  mm.add('(min-width: 961px)', () => {
    ScrollTrigger.create({ trigger: '.memory', pin: '.memory-pin', start: 'top top', end: '+=140%', scrub: 0.6, animation: tl });
  });
  mm.add('(max-width: 960px)', () => {
    tl.pause(0);
    ScrollTrigger.create({ trigger: '.memory', start: 'top 60%', once: true, onEnter: () => void tl.play() });
  });
  // The shared tags flip when the dots arrive (scrubbing backwards flips them back).
  tl.eventCallback('onUpdate', () => {
    const shared = tl.progress() > 0.82;
    $$('.orbit-notes span:first-child').forEach((s) => s.classList.toggle('is-shared', shared));
    if (shared && !orbit.dataset.greeted) {
      orbit.dataset.greeted = '1';
      const core = $('.memory-core');
      stage.hello(core, 'wink');
    }
    if (!shared) delete orbit.dataset.greeted;
  });
}

// ---------- think + deepsearch ----------

export function think(reduced: boolean) {
  const block = $<HTMLDetailsElement>('.think-block');
  const steps = $('.think-steps');
  const sources = $('.sources');
  const answer = $('[data-answer]');
  const label = $('[data-think-label]');
  const STEPS = ['Planned 3 searches', 'Searched: gpt-oss 20b tool calling', 'Searched: ollama gpt-oss tools', 'Read 6 pages', 'Dropped 2 that repeated others'];
  const SOURCES = [
    ['1', 'openai.com', 'Introducing gpt-oss'],
    ['2', 'ollama.com', 'gpt-oss · tools'],
    ['3', 'github.com/openai', 'gpt-oss README'],
  ];
  const ANSWER = 'Yes, it was built for it. OpenAI trained gpt-oss for reasoning and tool use [1], and Ollama runs its tool calls natively [2]. It always reasons before it answers, so set its reasoning effort to low for quick jobs [3].';
  const fmt = (s: string) => escape(s).replace(/\[(\d)\]/g, '<sup>[$1]</sup>');
  const final = () => {
    steps.innerHTML = STEPS.map((s) => `<li>${escape(s)}</li>`).join('');
    sources.innerHTML = SOURCES.map(([n, host, title]) => `<div class="source"><b>[${n}] ${host}</b>${escape(title!)}<span>read in full</span></div>`).join('');
    answer.innerHTML = fmt(ANSWER);
    label.textContent = 'Thought for 6s';
  };
  if (reduced) return final();
  const run = () => {
    steps.innerHTML = '';
    sources.innerHTML = '';
    answer.innerHTML = '';
    block.open = true;
    block.classList.add('is-thinking');
    label.textContent = 'Thinking';
    const tl = gsap.timeline();
    STEPS.forEach((s) => {
      tl.add(() => {
        const li = document.createElement('li');
        li.textContent = s;
        steps.append(li);
        gsap.from(li, { opacity: 0, x: -10, duration: 0.4 });
      }, '+=0.55');
    });
    tl.add(() => {
      block.classList.remove('is-thinking');
      label.textContent = 'Thought for 6s';
    }, '+=0.4');
    SOURCES.forEach(([n, host, title]) => {
      tl.add(() => {
        sources.insertAdjacentHTML('beforeend', `<div class="source"><b>[${n}] ${host}</b>${escape(title!)}<span>read in full</span></div>`);
        gsap.from(sources.lastElementChild, { y: 16, opacity: 0, duration: 0.5, ease: 'back.out(2)' });
      }, '+=0.2');
    });
    const words = ANSWER.split(' ');
    words.forEach((_, i) => {
      tl.add(() => (answer.innerHTML = fmt(words.slice(0, i + 1).join(' '))), i ? '+=0.045' : '+=0.3');
    });
  };
  ScrollTrigger.create({ trigger: '.app-window', start: 'top 70%', once: true, onEnter: run });
}

// ---------- personalities ----------

const PERSONA_LOOK: Record<string, Look> = {
  Default: MASCOT.look,
  Fun: AGENTS.find((a) => a.id === 'fun')!.look,
  Tutor: AGENTS.find((a) => a.id === 'tutor')!.look,
  Concise: { body: '#ffffff', eyes: '#000000', accent: '#000000', finish: 'porcelain', gear: 'antenna' },
};
const PERSONA_ANSWER: Record<string, string> = {
  Default: 'If you build tools, servers or anything where speed and safety matter, yes. Expect a hard first month while the borrow checker teaches you how memory works. Start with the Rust Book and a small command-line tool.',
  Fun: 'Yes, if you enjoy arguing with a compiler that is always right. The borrow checker will humble you, then make you better. Bring snacks.',
  Tutor: 'Let us work it out. What do you build today? If speed or low-level control matters, Rust pays off. Try rewriting one small script in it and notice where the compiler stops you. That is where the learning is.',
  Concise: 'Yes, for systems, tools and speed. Start with the Rust Book.',
};

export function personas(stage: Stage, reduced: boolean) {
  const tabs = $('.persona-tabs');
  const out = $('.persona-a');
  const bot = $('.persona-bot');
  let current = 'Default';
  tabs.innerHTML = Object.keys(PERSONA_ANSWER)
    .map((p) => `<button role="tab" aria-selected="${p === current}" data-p="${p}">${p}</button>`)
    .join('');
  const show = (p: string, animate: boolean) => {
    current = p;
    $$('button', tabs).forEach((b) => b.setAttribute('aria-selected', String(b.dataset.p === p)));
    stage.setLook(bot, PERSONA_LOOK[p]!);
    const words = PERSONA_ANSWER[p]!.split(' ');
    out.innerHTML = words.map((w) => `<span class="w">${escape(w)}</span>`).join(' ');
    if (animate && !reduced) {
      gsap.from($$('.w', out), { yPercent: 60, opacity: 0, duration: 0.6, ease: 'expo.out', stagger: 0.018 });
      stage.hello(bot, p === 'Fun' ? 'wave' : 'wink');
    }
  };
  tabs.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (b && b.dataset.p !== current) show(b.dataset.p!, true);
  });
  show('Default', false);
}

// ---------- gpu fit ----------

export function gpuFit() {
  const gpuSel = $<HTMLSelectElement>('[data-gpu]');
  const ramSel = $<HTMLSelectElement>('[data-ram]');
  const list = $('.fit-list');
  gpuSel.innerHTML = GPUS.map((g, i) => `<option value="${i}" ${g.name.includes('4070') ? 'selected' : ''}>${escape(g.name)}</option>`).join('');
  const render = () => {
    const gpu = GPUS[Number(gpuSel.value)]!;
    const ram = Number(ramSel.value);
    const fits = MODELS.map((m) => fit(gpu, ram, m));
    const max = Math.max(1, ...fits.map((f) => f.tps ?? 0));
    list.innerHTML = fits
      .map(
        (f) => `<li class="fit-row">
        <div class="fit-name"><b>${escape(f.model.name)}</b><small>${escape(f.model.params)} · ${escape(f.model.good)}</small></div>
        <span class="fit-gb">${f.needGb} GB</span>
        <span class="fit-where" data-w="${f.where}">${WHERE_LABEL[f.where]}${f.where === 'split' ? ` · ${Math.round(f.share * 100)}% on card` : ''}</span>
        <div class="fit-speed"><span class="fit-bar"><i style="transform:scaleX(${f.tps ? Math.max(0.02, f.tps / max) : 0})"></i></span><span>${f.tps ? `~${f.tps} tok/s` : '—'}</span></div>
      </li>`,
      )
      .join('');
  };
  gpuSel.addEventListener('change', render);
  ramSel.addEventListener('change', render);
  render();
  list.insertAdjacentHTML('afterend', `<p class="fine" style="padding:16px var(--gutter) 0">Assumes ${CONTEXT / 1024}K of context with an 8-bit cache and DDR5-5600 memory. The app measures your real numbers.</p>`);
}

// ---------- connectors ----------

export function connectors() {
  const shuffled = [...CONNECTORS].sort(() => Math.random() - 0.5);
  const half = Math.ceil(shuffled.length / 2);
  $$('[data-conn-row]').forEach((row, i) => {
    row.innerHTML = shuffled
      .slice(i ? half : 0, i ? undefined : half)
      .map(([n]) => `<span>${escape(n)}</span><b>✦</b>`)
      .join('');
  });
  const input = $<HTMLInputElement>('[data-conn-search]');
  const out = $('.conn-results');
  const popular = ['GitHub', 'Notion', 'Gmail', 'Google Calendar', 'Slack', 'Linear', 'Spotify', 'Home Assistant', 'Google Drive', 'Postgres', 'Figma', 'Brave Search', 'Obsidian', 'Stripe', 'Discord', 'Jira'];
  const render = () => {
    const q = input.value.trim().toLowerCase();
    const hits = q ? CONNECTORS.filter(([n, c]) => n.toLowerCase().includes(q) || c.toLowerCase().includes(q)).slice(0, 30) : CONNECTORS.filter(([n]) => popular.includes(n));
    out.innerHTML = hits.length
      ? hits.map(([n, c]) => `<li>${escape(n)}<small>${c}</small></li>`).join('')
      : `<li>Not in this sample. The app searches the full MCP registry.<small>${escape(q)}</small></li>`;
  };
  input.addEventListener('input', render);
  render();
}
