// The agents shown on the site. Each one is a role in the openbot app: a job, a default model, a personality,
// permissions and a private memory. On the site each role is a glossy semi-3D bot icon with its own colours and gear.

export type Perm = 'allow' | 'ask' | 'deny';
export type Finish = 'gloss' | 'porcelain' | 'chrome' | 'matte' | 'disco' | 'satin' | 'gold' | 'glitter';
export type Gear = 'antenna' | 'headset' | 'hardhat' | 'monocle' | 'beret' | 'partyhat' | 'gradcap' | 'crown' | 'prototype';

export interface Look {
  body: string; // shell colour
  eyes: string; // eye glow colour
  accent: string; // ear pods and gear
  finish: Finish;
  gear: Gear;
  square?: boolean; // square eyes (the prototype)
}

export interface Agent {
  id: string;
  name: string;
  no: string;
  kind: 'mascot' | 'role' | 'persona' | 'core' | 'secret';
  tagline: string;
  job: string;
  model: string;
  persona: string;
  permissions: Record<'web' | 'files' | 'shell' | 'connectors' | 'memory', Perm>;
  memories: string[];
  look: Look;
  run: { prompt: string; steps: string[]; answer: string };
}

export const MASCOT: Agent = {
  id: 'openbot',
  name: 'openbot',
  no: '00',
  kind: 'mascot',
  tagline: 'Hi. I run on your PC.',
  job: 'The default assistant: answers, thinks, searches and hands work to the other agents.',
  model: 'Qwen3 8B',
  persona: 'Default',
  permissions: { web: 'allow', files: 'ask', shell: 'ask', connectors: 'ask', memory: 'allow' },
  memories: [],
  look: { body: '#16181d', eyes: '#8199ff', accent: '#4466ff', finish: 'gloss', gear: 'antenna' },
  run: { prompt: 'Hi!', steps: [], answer: 'Hi. I run on your PC.' },
};

export const AGENTS: Agent[] = [
  {
    id: 'coder',
    name: 'Coder',
    no: '04',
    kind: 'role',
    tagline: 'Reads the repo before it touches it.',
    job: 'Writes, fixes and explains code inside the folders you give it. Runs the tests before it says done.',
    model: 'gpt-oss 20B',
    persona: 'Concise',
    permissions: { web: 'allow', files: 'ask', shell: 'ask', connectors: 'ask', memory: 'allow' },
    memories: ['Uses pnpm, not npm', 'Tabs, width 4', 'Tests live in /test', 'Small commits'],
    look: { body: '#141b33', eyes: '#ffb547', accent: '#ffb547', finish: 'glitter', gear: 'headset' },
    run: {
      prompt: 'Why does my date parser fail on 2026-02-29?',
      steps: ['Read src/date.ts', 'Ran pnpm test date', '1 failing: the leap-year check'],
      answer: '2026 is not a leap year, so February 29 does not exist. Your parser rolls it over to March 1 instead of rejecting it. On line 42, check the day against daysInMonth(year, month) before building the Date.',
    },
  },
  {
    id: 'planner',
    name: 'Planner',
    no: '07',
    kind: 'role',
    tagline: 'Breaks big asks into small steps.',
    job: 'Turns a goal into a plan with steps and dates, then hands each step to the agent that should do it.',
    model: 'Qwen3 14B',
    persona: 'Default',
    permissions: { web: 'allow', files: 'deny', shell: 'deny', connectors: 'ask', memory: 'allow' },
    memories: ['Works Monday to Thursday', 'Launch is January 12', 'Likes checklists'],
    look: { body: '#eef0ea', eyes: '#2c5cff', accent: '#ff6a2c', finish: 'porcelain', gear: 'hardhat' },
    run: {
      prompt: 'Plan a launch for my app in two weeks.',
      steps: ['Recalled: launch is January 12', 'Split it into 4 tracks', 'Handed the landing page copy to Writer'],
      answer: 'Week 1: freeze features, fix the top five bugs, write the landing page (Writer has it). Week 2: beta with 20 people, record a 60-second demo, draft the post. Launch January 12 at 9am.',
    },
  },
  {
    id: 'researcher',
    name: 'Researcher',
    no: '11',
    kind: 'role',
    tagline: 'DeepSearch, with receipts.',
    job: 'Searches the web, reads the pages and answers with numbered sources. Never claims what it did not read.',
    model: 'Qwen3 8B',
    persona: 'Default',
    permissions: { web: 'allow', files: 'deny', shell: 'deny', connectors: 'allow', memory: 'ask' },
    memories: ['Primary sources first', 'Reads on a phone, so keep it short'],
    look: { body: '#c9ccd2', eyes: '#3fd7ff', accent: '#e8c46a', finish: 'chrome', gear: 'monocle' },
    run: {
      prompt: 'Is gpt-oss 20B good at tool calls?',
      steps: ['Planned 3 searches', 'Read 6 pages', 'Dropped 2 that repeated others'],
      answer: 'Yes, it was built for it. OpenAI trained gpt-oss for reasoning and tool use [1], and Ollama runs its tool calls natively [2]. It always reasons before it answers, so set its reasoning effort to low for quick jobs [3].',
    },
  },
  {
    id: 'writer',
    name: 'Writer',
    no: '22',
    kind: 'role',
    tagline: 'Your voice, minus the typos.',
    job: 'Drafts, edits and tightens anything with words. Learns how you write from what you keep.',
    model: 'Qwen3 8B',
    persona: 'Default',
    permissions: { web: 'ask', files: 'ask', shell: 'deny', connectors: 'ask', memory: 'allow' },
    memories: ['Sentence case headings', 'No exclamation marks', 'Signs off with "cheers"'],
    look: { body: '#262322', eyes: '#ff8a7a', accent: '#ff5a5f', finish: 'matte', gear: 'beret' },
    run: {
      prompt: 'Make this email shorter.',
      steps: ['Recalled your sign-off', '164 words down to 41'],
      answer: 'Hi Sam, the demo moved to Thursday at 2pm, same link. If that clashes, reply with a time that works and I will move it. Cheers',
    },
  },
  {
    id: 'fun',
    name: 'Fun mode',
    no: '69',
    kind: 'persona',
    tagline: 'Same brain, worse attitude.',
    job: 'A personality, not a job: any agent can wear it. Witty, a little roasty, still correct.',
    model: 'Any',
    persona: 'Fun',
    permissions: { web: 'allow', files: 'deny', shell: 'deny', connectors: 'deny', memory: 'ask' },
    memories: ['You laughed at the pigeon joke'],
    look: { body: '#ff4fae', eyes: '#ffffff', accent: '#ffd23f', finish: 'disco', gear: 'partyhat' },
    run: {
      prompt: 'Is it bad to have 47 browser tabs open?',
      steps: ['Thought for 2s'],
      answer: 'Bad? No. A cry for help? Slightly. Every tab is a tiny promise to your future self, and your future self is tired. Bookmark the ones you love, close the rest, and nobody has to know.',
    },
  },
  {
    id: 'tutor',
    name: 'Tutor',
    no: '15',
    kind: 'persona',
    tagline: 'Explains it twice, differently.',
    job: 'Teaches instead of telling: asks what you already know, then builds from there.',
    model: 'Qwen3 4B',
    persona: 'Tutor',
    permissions: { web: 'allow', files: 'deny', shell: 'deny', connectors: 'deny', memory: 'allow' },
    memories: ['Learning Spanish, level A2', 'Likes worked examples'],
    look: { body: '#2f6b4c', eyes: '#ffe27a', accent: '#1b1d1c', finish: 'satin', gear: 'gradcap' },
    run: {
      prompt: 'Why is the sky blue?',
      steps: ['Recalled: likes worked examples'],
      answer: 'Sunlight holds every colour. Air scatters short blue waves far more than long red ones, so blue light bounces around the whole sky and reaches you from every direction. Quick check: what colour is a sunset, and why?',
    },
  },
  {
    id: 'core',
    name: 'Shared memory',
    no: '01',
    kind: 'core',
    tagline: 'What every agent knows.',
    job: 'Not an agent: the memory every agent reads. Promote anything from a private memory and the whole team knows it.',
    model: 'Local embeddings',
    persona: 'None',
    permissions: { web: 'deny', files: 'deny', shell: 'deny', connectors: 'deny', memory: 'allow' },
    memories: ['Your name is Riley', 'Time zone: Austin', 'Building: openbot'],
    look: { body: '#d4a843', eyes: '#fff6cf', accent: '#f6e7b0', finish: 'gold', gear: 'crown' },
    run: {
      prompt: 'What do you know about me?',
      steps: ['Read shared memory (3 items)', 'Read Planner memory (3 items)'],
      answer: 'Shared: your name is Riley, you are in Austin and you are building openbot. Planner also knows your launch is January 12. Coder and Writer keep their own notes, and you can see and delete every one of them.',
    },
  },
];

export const SECRET: Agent = {
  id: 'prototype',
  name: 'Prototype',
  no: '000',
  kind: 'secret',
  tagline: 'You found it.',
  job: 'The look of the very first test build. Unlocked by the code you just typed.',
  model: 'Any',
  persona: 'Fun',
  permissions: { web: 'ask', files: 'ask', shell: 'ask', connectors: 'ask', memory: 'ask' },
  memories: ['up up down down left right left right b a'],
  look: { body: '#0d0d0d', eyes: '#ff2a2a', accent: '#ff2a2a', finish: 'gloss', gear: 'prototype', square: true },
  run: { prompt: 'Who are you?', steps: ['Booted test build 0.0.1'], answer: 'The first bot that ever said hello. Wear me with pride.' },
};

export const byId = (id: string): Agent | undefined => [MASCOT, ...AGENTS, SECRET].find((a) => a.id === id);
