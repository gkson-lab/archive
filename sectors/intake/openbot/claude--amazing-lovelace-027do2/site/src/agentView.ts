// The page for one agent: its bot big, its job, model and personality, its permissions, its private memory,
// an example of it at work, and a big link on to the next agent.
import { AGENTS, SECRET, type Agent } from './agents';
import { escape } from './ui';

const PERM_LABEL: Record<keyof Agent['permissions'], string> = {
  web: 'Web',
  files: 'Your files',
  shell: 'Commands',
  connectors: 'Connectors',
  memory: 'Memory',
};

export function agentList(secret: boolean): Agent[] {
  return secret ? [...AGENTS, SECRET] : AGENTS;
}

export function renderAgent(a: Agent, secret: boolean): string {
  const list = agentList(secret);
  const i = Math.max(0, list.findIndex((x) => x.id === a.id));
  const next = list[(i + 1) % list.length]!;
  const prev = list[(i - 1 + list.length) % list.length]!;
  const fmt = (s: string) => escape(s).replace(/\[(\d)\]/g, '<sup>[$1]</sup>');
  return `
  <div class="av-top">
    <a class="link" href="#agents" data-home>← All agents</a>
    <span>${String(i + 1).padStart(2, '0')} / ${String(list.length).padStart(2, '0')}</span>
    <span><a class="link" href="#/agent/${prev.id}">Prev</a> · <a class="link" href="#/agent/${next.id}">Next</a></span>
  </div>
  <section class="av-hero" style="--c:${a.look.eyes}">
    <span class="av-no" aria-hidden="true">${a.no}</span>
    <div>
      <p class="label">${a.kind === 'persona' ? 'Personality' : a.kind === 'core' ? 'Memory' : a.kind === 'secret' ? 'Secret' : 'Role'} · No. ${a.no}</p>
      <h1 class="av-name" data-split>${escape(a.name)}</h1>
      <p class="av-tag">${escape(a.tagline)}</p>
      <p class="av-job">${escape(a.job)}</p>
      <div class="av-cta">
        <button class="btn btn-accent" type="button" data-build-like="${a.id}" data-magnetic><span>Build one like this</span></button>
        <a class="btn btn-ghost" href="#download" data-home data-magnetic><span>Get openbot</span></a>
      </div>
    </div>
    <div class="av-bot" data-bot="${a.id}" data-greet="wave" data-cursor="Hi!"></div>
  </section>
  <dl class="av-facts">
    <div><dt>Default model</dt><dd>${escape(a.model)}</dd></div>
    <div><dt>Personality</dt><dd>${escape(a.persona)}</dd></div>
    <div><dt>Memory</dt><dd>${a.kind === 'core' ? 'Shared by all' : 'Private + shared'}</dd></div>
  </dl>
  <section class="av-section">
    <h3>Permissions</h3>
    <div class="av-perms">
      ${(Object.keys(PERM_LABEL) as (keyof Agent['permissions'])[])
        .map((k) => `<div class="av-perm" data-v="${a.permissions[k]}"><span>${PERM_LABEL[k]}</span><b>${a.permissions[k]}</b></div>`)
        .join('')}
    </div>
  </section>
  <section class="av-section">
    <h3>${a.kind === 'core' ? 'What it holds' : 'What it remembers'}</h3>
    <ul class="av-mem">${a.memories.map((m) => `<li>${escape(m)}</li>`).join('')}</ul>
  </section>
  <section class="av-section">
    <h3>At work</h3>
    <div class="av-run">
      <p class="msg-user">${escape(a.run.prompt)}</p>
      <ol>${a.run.steps.map((s) => `<li>${escape(s)}</li>`).join('')}</ol>
      <p class="msg-bot">${fmt(a.run.answer)}</p>
      <p class="fine">Example of how this agent answers.</p>
    </div>
  </section>
  <a class="av-next" href="#/agent/${next.id}" data-cursor="Next">
    <small>Next agent · No. ${next.no}</small>
    <b>${escape(next.name)} →</b>
  </a>`;
}
