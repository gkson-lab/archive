// What the engine sends, as the interface uses it. Mirrors engine/src (roles.ts, chat.ts, models/gateway.ts, tools/mcp.ts).
export type Think = 'off' | 'low' | 'medium' | 'high';
export type Perm = 'allow' | 'ask' | 'deny';
export type Finish = 'gloss' | 'porcelain' | 'chrome' | 'matte' | 'disco' | 'satin' | 'gold' | 'glitter';
export type Gear = 'antenna' | 'headset' | 'hardhat' | 'monocle' | 'beret' | 'partyhat' | 'gradcap' | 'crown' | 'prototype';

export interface Look {
  body: string;
  eyes: string;
  accent: string;
  finish: Finish | string;
  gear: Gear | string;
}

export interface Role {
  id: string;
  name: string;
  number?: number;
  job: string;
  prompt: string;
  model?: string;
  persona: string;
  look: Look;
  permissions: Record<string, Perm>;
  folders: string[];
  max_steps: number;
  builtin: boolean;
  changed: boolean;
}

export interface Persona {
  id: string;
  name: string;
  about: string;
  prompt: string;
}

export interface Chat {
  id: string;
  title: string;
  role_id: string;
  persona_id: string;
  model: string;
  system: string;
  created_at: string;
  updated_at: string;
  pinned?: number;
  compare?: string | null;
  running?: boolean;
}

export interface Attachment {
  id: number;
  name: string;
  mime: string;
  kind: 'image' | 'text' | 'pdf' | 'other';
  size: number;
}
export interface Source {
  n: number;
  title: string;
  url: string;
}

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface Message {
  id: number;
  role: 'user' | 'assistant' | 'tool' | 'system';
  content: string;
  context: string | null;
  reasoning: string | null;
  tool_calls: ToolCall[] | null;
  tool_call_id: string | null;
  meta: {
    model?: string;
    agent?: string;
    thoughtMs?: number;
    stopped?: boolean;
    attachments?: Attachment[];
    sources?: Source[];
    tool?: string;
    summary?: string;
    ok?: boolean;
    steps?: Step[];
    usage?: { input: number; output: number; estimated: boolean };
    think?: Think;
    deepSearch?: boolean;
    [k: string]: unknown;
  };
  created_at: string;
}

export interface Step {
  type: string;
  agent?: string;
  depth?: number;
  summary?: string;
  name?: string;
  ok?: boolean;
  preview?: string;
  decision?: string;
  task?: string;
}

export interface Fit {
  needGb: number;
  where: 'gpu' | 'split' | 'cpu' | 'no';
  gpuShare: number;
  tokensPerSec: number | null;
  verdict: 'fits' | 'slow' | 'no';
}

export interface ModelInfo {
  ref: string;
  provider: string;
  id: string;
  label: string;
  local: boolean;
  tools: boolean;
  vision: boolean;
  thinks: 'no' | 'hybrid' | 'always';
  ready: boolean;
  featured: boolean;
  fit?: Fit;
  about?: string;
  sizeGb?: number;
}

export interface ModelList {
  models: ModelInfo[];
  errors: string[];
  ollama: boolean;
  default: string;
  vision?: string;
  embeddings?: string;
}

export interface Pull {
  name: string;
  status: string;
  completed: number;
  total: number;
  error?: string;
  done: boolean;
}

export interface Hardware {
  gpu: { name: string; vramGb: number; bandwidthGbs: number | null; unified: boolean } | null;
  ramGb: number;
  ramMts: number | null;
  cpu: string;
  os: string;
}

export interface Health {
  ok: boolean;
  version: string;
  ollama: {
    reachable: boolean;
    version: string | null;
    warnings: string[];
    loaded: { name: string; contextLength: number | null; sizeGb: number; onCard: number }[];
    /** Where Ollama answers, and whether that is another PC. */
    url: string;
    remote: boolean;
  };
  warnings: string[];
  /** This device reaches openbot over Tailscale. */
  viaTailnet: boolean;
}

/** Using openbot from other devices over Tailscale (GET /remote, on the PC running openbot only). */
export interface RemoteStatus {
  enabled: boolean;
  listening: boolean;
  port: number;
  urls: string[];
  pages: boolean;
  hasKey: boolean;
  error: string | null;
  key: string | null;
}

export interface TailnetDevice {
  name: string;
  dns: string;
  ips: string[];
  os: string;
  online: boolean;
}

export interface TailscaleStatus {
  installed: boolean;
  running: boolean;
  state: string;
  tailnet: string | null;
  self: TailnetDevice | null;
  peers: TailnetDevice[];
  error?: string;
}

export type ConnectorStatus = 'off' | 'connecting' | 'ready' | 'needs-key' | 'needs-sign-in' | 'error';
export interface Connector {
  id: string;
  name: string;
  category: string;
  about: string;
  transport: 'stdio' | 'http' | 'sse';
  command?: string;
  args: string[];
  env: Record<string, string>;
  url?: string;
  headers: Record<string, string>;
  auth: 'none' | 'token' | 'oauth';
  token_help?: string;
  needs?: string;
  source: 'pinned' | 'registry' | 'custom';
  enabled: boolean;
  folders: string[];
  file?: string;
  status: ConnectorStatus;
  error?: string;
  tools: { name: string; description: string }[];
  missing: string[];
}

export interface CatalogEntry {
  name: string;
  title: string;
  description: string;
  version: string;
  website?: string;
  repository?: string;
  connector: Omit<Connector, 'enabled' | 'folders' | 'status' | 'error' | 'tools' | 'missing'>;
  asks: { name: string; description: string; secret: boolean; required: boolean; where: 'env' | 'header' }[];
}

export interface MemoryItem {
  id: number;
  scope: string;
  text: string;
  source_chat: string | null;
  created_at: string;
  updated_at: string;
  embedded: boolean;
}

export interface Approval {
  id: string;
  call?: string;
  chatId?: string;
  agent: string;
  tool: string;
  capability: string;
  summary: string;
  args: unknown;
}

export interface Settings {
  think: Think | null;
  profanity: boolean | null;
  'persona.custom': string | null;
  'user.name': string | null;
  'role.default': string | null;
  'model.default': string | null;
  theme: 'dark' | 'light' | 'system' | null;
  'motion.reduced': boolean | null;
  'secret.unlocked': boolean | null;
  'ollama.url': string | null;
  'remote.enabled': boolean | null;
  'remote.port': number | null;
  'checklist.dismissed': boolean | null;
  'update.check': boolean | null;
  'crash.reports': boolean | null;
}

export interface EngineEvent {
  type: string;
  [k: string]: any;
}

/** GET /update: whether a newer openbot is on GitHub. */
export interface UpdateCheck {
  mode: 'git' | 'download' | 'installer';
  available: boolean;
  current: string;
  latest: string | null;
  behind: number;
  changes: string[];
  url: string;
  error?: string;
}
