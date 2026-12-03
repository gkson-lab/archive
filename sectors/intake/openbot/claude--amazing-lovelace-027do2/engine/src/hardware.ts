// Which local models this PC can run, and how fast. Everything here is arithmetic on published sizes: a model's
// weights, plus the memory its context needs (the KV cache), plus some working memory, against the graphics card's
// memory and then the system's. Speed is estimated from memory bandwidth, because generating a token means reading
// the model's weights once. Expect +/- 40%: `ollama run <model> --verbose` measures the real speed.
// Ported from Onyx Agents by GK Labs (MIT), with Apple Silicon added.
import { execFile } from 'node:child_process';
import { cpus, totalmem } from 'node:os';

export interface Hardware {
  gpu: { name: string; vramGb: number; bandwidthGbs: number | null; unified: boolean } | null;
  ramGb: number;
  /** DDR transfer rate, e.g. 6000. Null when not known; a typical DDR5 speed is then assumed. */
  ramMts: number | null;
  cpu: string;
  os: string;
}

/**
 * Models in Ollama at their default quantization (Q4_K_M; gpt-oss ships in MXFP4). kvKb: KV cache per token at fp16.
 * tools: reliable tool calls, which agents need. vision: reads images. thinks: no, hybrid (Think switches it on and
 * off) or always (reasons before every answer; Think sets how much).
 */
export interface CatalogEntry {
  id: string;
  label: string;
  maker: string;
  params: string;
  weightsGb: number;
  activeGb: number;
  kvKb: number;
  moe: boolean;
  tools: boolean;
  vision: boolean;
  thinks: 'no' | 'hybrid' | 'always';
  good: string;
}
export const CATALOG: readonly CatalogEntry[] = [
  { id: 'qwen3:4b-instruct', label: 'Qwen3 4B', maker: 'Alibaba', params: '4B', weightsGb: 2.5, activeGb: 2.5, kvKb: 144, moe: false, tools: true, vision: false, thinks: 'no', good: 'Quick answers on any PC' },
  { id: 'qwen3:8b', label: 'Qwen3 8B', maker: 'Alibaba', params: '8B', weightsGb: 5.2, activeGb: 5.2, kvKb: 144, moe: false, tools: true, vision: false, thinks: 'hybrid', good: 'Everyday chat and agent work' },
  { id: 'gpt-oss:20b', label: 'gpt-oss 20B', maker: 'OpenAI', params: '21B MoE, 3.6B active', weightsGb: 13, activeGb: 2.4, kvKb: 48, moe: true, tools: true, vision: false, thinks: 'always', good: 'Reasoning and tool use' },
  { id: 'qwen3:14b', label: 'Qwen3 14B', maker: 'Alibaba', params: '14B', weightsGb: 9.3, activeGb: 9.3, kvKb: 160, moe: false, tools: true, vision: false, thinks: 'hybrid', good: 'Code, plans and tool use' },
  { id: 'qwen3:30b', label: 'Qwen3 30B', maker: 'Alibaba', params: '30B MoE, 3B active', weightsGb: 19, activeGb: 2.1, kvKb: 96, moe: true, tools: true, vision: false, thinks: 'hybrid', good: 'Hard reasoning, still quick' },
  { id: 'gemma3:12b', label: 'Gemma 3 12B', maker: 'Google', params: '12B', weightsGb: 8.1, activeGb: 8.1, kvKb: 120, moe: false, tools: false, vision: true, thinks: 'no', good: 'Reads images, other languages' },
  { id: 'qwen3:1.7b', label: 'Qwen3 1.7B', maker: 'Alibaba', params: '1.7B', weightsGb: 1.4, activeGb: 1.4, kvKb: 112, moe: false, tools: true, vision: false, thinks: 'hybrid', good: 'Very old or slow PCs' },
  { id: 'qwen3:32b', label: 'Qwen3 32B', maker: 'Alibaba', params: '32B', weightsGb: 20, activeGb: 20, kvKb: 256, moe: false, tools: true, vision: false, thinks: 'hybrid', good: 'Hard reasoning on a big card' },
  { id: 'qwen3-coder:30b', label: 'Qwen3 Coder 30B', maker: 'Alibaba', params: '30B MoE, 3.3B active', weightsGb: 19, activeGb: 2.2, kvKb: 96, moe: true, tools: true, vision: false, thinks: 'no', good: 'Writing code' },
  { id: 'mistral-small3.2:24b', label: 'Mistral Small 3.2', maker: 'Mistral', params: '24B', weightsGb: 15, activeGb: 15, kvKb: 160, moe: false, tools: true, vision: true, thinks: 'no', good: 'Writing, and reads images' },
  { id: 'llama3.1:8b', label: 'Llama 3.1 8B', maker: 'Meta', params: '8B', weightsGb: 4.9, activeGb: 4.9, kvKb: 128, moe: false, tools: true, vision: false, thinks: 'no', good: 'A fast everyday model' },
  { id: 'deepseek-r1:14b', label: 'DeepSeek R1 14B', maker: 'DeepSeek', params: '14B', weightsGb: 9, activeGb: 9, kvKb: 192, moe: false, tools: false, vision: false, thinks: 'always', good: 'Step-by-step reasoning (chat only)' },
  { id: 'phi4:14b', label: 'Phi-4 14B', maker: 'Microsoft', params: '14B', weightsGb: 9.1, activeGb: 9.1, kvKb: 200, moe: false, tools: false, vision: false, thinks: 'no', good: 'Maths and logic (chat only)' },
];
/** The embedding model memory uses. Not a chat model. */
export const EMBED_MODEL = { id: 'nomic-embed-text', weightsGb: 0.27 };

export const catalogEntry = (id: string): CatalogEntry | undefined => CATALOG.find((m) => m.id === id || `${m.id}:latest` === id);

/** A guess for a model that isn't in the catalog (something you pulled yourself). */
export function guessThinks(id: string): CatalogEntry['thinks'] {
  if (/gpt-oss|deepseek-r1|magistral|reasoning|qwq/.test(id)) return 'always';
  if (/^qwen3(?!-coder)(?!.*instruct)/.test(id)) return 'hybrid';
  return 'no';
}

// Memory bandwidth in GB/s. Generation speed follows it almost directly.
const GPU_BANDWIDTH: [RegExp, number][] = [
  [/5090/, 1792], [/5080/, 960], [/5070 ?ti/i, 896], [/5070/, 672], [/5060 ?ti/i, 448], [/5060/, 448],
  [/4090/, 1008], [/4080 ?super/i, 736], [/4080/, 717], [/4070 ?ti ?super/i, 672], [/4070/, 504], [/4060 ?ti/i, 288], [/4060/, 272],
  [/3090 ?ti/i, 1008], [/3090/, 936], [/3080 ?ti/i, 912], [/3080/, 760], [/3070/, 448], [/3060 ?ti/i, 448], [/3060/, 360],
  [/M\d Ultra/, 800], [/M4 Max/, 546], [/M[123] Max/, 400], [/M4 Pro/, 273], [/M[12] Pro/, 200], [/M3 Pro/, 150],
  [/M5/, 153], [/M4/, 120], [/M[23]\b/, 100], [/M1\b/, 68],
];
export const bandwidthOf = (gpuName: string): number | null => GPU_BANDWIDTH.find(([re]) => re.test(gpuName))?.[1] ?? null;

// The desktop, the browser and the driver hold 1 to 2 GB of the card. With less spare, a model that does not quite
// fit is split onto the processor (slow) or fails to load.
const GPU_RESERVED_GB = 2.0;
// openbot recommends Ollama keep the context cache at 8 bits (OLLAMA_KV_CACHE_TYPE=q8_0), which halves it.
const KV_FACTOR = 0.5;
const RAM_RESERVED_GB = 8;
const OVERHEAD_GB = 0.6;
const GPU_EFF = 0.75;
const RAM_EFF = 0.6;
const SPLIT_PENALTY = 0.8;
const MOE_EFF = 0.5;

export interface Fit {
  needGb: number;
  where: 'gpu' | 'split' | 'cpu' | 'no';
  gpuShare: number;
  tokensPerSec: number | null;
  /** What the model picker shows: fits (quick on the card), slow, or won't fit. */
  verdict: 'fits' | 'slow' | 'no';
}

export function fit(hw: Hardware, model: Pick<CatalogEntry, 'weightsGb' | 'activeGb' | 'kvKb' | 'moe'>, context: number): Fit {
  const needGb = Math.round((model.weightsGb + (model.kvKb * context * KV_FACTOR) / 1024 / 1024 + OVERHEAD_GB) * 10) / 10;
  const gpuFree = hw.gpu ? Math.max(0, hw.gpu.vramGb - GPU_RESERVED_GB) : 0;
  // On Apple Silicon the card and the processor share one memory, already counted as the card's.
  const ramFree = hw.gpu?.unified ? 0 : Math.max(0, hw.ramGb - RAM_RESERVED_GB);
  const share = needGb <= gpuFree ? 1 : gpuFree / needGb;
  const where = share === 1 ? 'gpu' : needGb > gpuFree + ramFree ? 'no' : share > 0 ? 'split' : 'cpu';
  if (where === 'no') return { needGb, where, gpuShare: 0, tokensPerSec: null, verdict: 'no' };
  const gbw = (hw.gpu?.bandwidthGbs ?? 400) * GPU_EFF;
  const rbw = (((hw.ramMts ?? 5600) * 8 * 2) / 1000) * RAM_EFF; // two memory channels, 8 bytes each
  const seconds = (share * model.activeGb) / gbw + ((1 - share) * model.activeGb) / rbw;
  let tps = 1 / seconds;
  if (where === 'split') tps *= SPLIT_PENALTY;
  if (model.moe) tps *= MOE_EFF;
  const tokensPerSec = Math.round(tps);
  return { needGb, where, gpuShare: Math.round(share * 100) / 100, tokensPerSec, verdict: where === 'gpu' && tokensPerSec >= 15 ? 'fits' : 'slow' };
}

/** The context to run with: 16K when Qwen3 8B fits on the card with it (32K on a 24 GB card), else 8K. */
export function chooseContext(hw: Hardware): number {
  const eight = CATALOG.find((m) => m.id === 'qwen3:8b')!;
  for (const ctx of hw.gpu && hw.gpu.vramGb >= 24 ? [32768, 16384] : [16384]) if (fit(hw, eight, ctx).where === 'gpu') return ctx;
  return 8192;
}

/** Ollama settings openbot recommends for this PC, and why. Shown in Models; set them before starting Ollama. */
export function ollamaAdvice(hw: Hardware): { context: number; env: Record<string, string>; notes: string[] } {
  const context = chooseContext(hw);
  const notes: string[] = [];
  if (!hw.gpu) notes.push('No supported graphics card was found (NVIDIA or Apple Silicon), so models run on the processor, slowly. If you have an NVIDIA card, check that its driver is installed: nvidia-smi should work.');
  if (hw.gpu && hw.gpu.bandwidthGbs === null) notes.push(`The speed of "${hw.gpu.name}" isn't in openbot's table, so 400 GB/s was assumed.`);
  return {
    context,
    env: { OLLAMA_CONTEXT_LENGTH: String(context), OLLAMA_FLASH_ATTENTION: '1', OLLAMA_KV_CACHE_TYPE: 'q8_0', OLLAMA_KEEP_ALIVE: '30m' },
    notes,
  };
}

type Exec = (cmd: string, args: string[]) => Promise<string>;
const run: Exec = (cmd, args) => new Promise((done) => execFile(cmd, args, { timeout: 8000, windowsHide: true }, (err, out) => done(err ? '' : String(out))));

/** Looks at this PC: an NVIDIA card through nvidia-smi, Apple Silicon through sysctl, memory and processor through the OS. */
export async function detect(o: { exec?: Exec; platform?: NodeJS.Platform } = {}): Promise<Hardware> {
  const exec = o.exec ?? run;
  const platform = o.platform ?? process.platform;
  const ramGb = Math.round(totalmem() / 1024 ** 3);
  let gpu: Hardware['gpu'] = null;
  if (platform === 'darwin') {
    const chip = (await exec('sysctl', ['-n', 'machdep.cpu.brand_string'])).trim();
    // macOS lets the graphics side use about 70% of unified memory.
    if (/^Apple M/.test(chip)) gpu = { name: chip, vramGb: Math.round(ramGb * 0.7 * 10) / 10, bandwidthGbs: bandwidthOf(chip), unified: true };
  } else {
    const smi = (await exec('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'])).trim().split('\n')[0];
    if (smi) {
      const [name, mib] = smi.split(',').map((x) => x.trim());
      gpu = { name: name!, vramGb: Math.round((Number(mib) / 1024) * 10) / 10, bandwidthGbs: bandwidthOf(name!), unified: false };
    }
  }
  let ramMts: number | null = null;
  if (platform === 'win32') {
    const speed = (await exec('powershell', ['-NoProfile', '-Command', '(Get-CimInstance Win32_PhysicalMemory | Select-Object -First 1).ConfiguredClockSpeed'])).trim();
    if (/^\d+$/.test(speed)) ramMts = Number(speed);
  }
  return { gpu, ramGb, ramMts, cpu: cpus()[0]?.model.trim() ?? 'unknown', os: platform };
}
