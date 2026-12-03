// Which models a PC can run, and roughly how fast. The arithmetic is Onyx Agents' (gkson-lab/onyx,
// agents/apps/server/src/hardware.ts, MIT): weights, plus the context cache, plus working memory, against the
// graphics card and then system memory. Speed follows memory bandwidth, since every token reads the weights once.

export interface Model { id: string; name: string; maker: string; params: string; weightsGb: number; activeGb: number; kvKb: number; moe: boolean; good: string }
export interface Gpu { name: string; vramGb: number; bandwidth: number; unified?: boolean }
export interface Fit { model: Model; needGb: number; where: 'gpu' | 'split' | 'cpu' | 'no'; share: number; tps: number | null }

export const MODELS: Model[] = [
  { id: 'qwen3:4b-instruct', name: 'Qwen3 4B', maker: 'Alibaba', params: '4B', weightsGb: 2.5, activeGb: 2.5, kvKb: 144, moe: false, good: 'quick replies' },
  { id: 'qwen3:8b', name: 'Qwen3 8B', maker: 'Alibaba', params: '8B', weightsGb: 5.2, activeGb: 5.2, kvKb: 144, moe: false, good: 'everyday chat' },
  { id: 'gemma3:12b', name: 'Gemma 3 12B', maker: 'Google', params: '12B', weightsGb: 8.1, activeGb: 8.1, kvKb: 120, moe: false, good: 'reads images' },
  { id: 'gpt-oss:20b', name: 'gpt-oss 20B', maker: 'OpenAI', params: '21B MoE, 3.6B active', weightsGb: 13, activeGb: 2.4, kvKb: 48, moe: true, good: 'reasoning and tools' },
  { id: 'qwen3:14b', name: 'Qwen3 14B', maker: 'Alibaba', params: '14B', weightsGb: 9.3, activeGb: 9.3, kvKb: 160, moe: false, good: 'code and tools' },
  { id: 'qwen3:30b', name: 'Qwen3 30B', maker: 'Alibaba', params: '30B MoE, 3B active', weightsGb: 19, activeGb: 2.1, kvKb: 96, moe: true, good: 'thinks hard' },
  { id: 'qwen3:32b', name: 'Qwen3 32B', maker: 'Alibaba', params: '32B', weightsGb: 20, activeGb: 20, kvKb: 256, moe: false, good: 'big-card reasoning' },
];

export const GPUS: Gpu[] = [
  { name: 'NVIDIA RTX 5090 · 32 GB', vramGb: 32, bandwidth: 1792 },
  { name: 'NVIDIA RTX 5080 · 16 GB', vramGb: 16, bandwidth: 960 },
  { name: 'NVIDIA RTX 5070 Ti · 16 GB', vramGb: 16, bandwidth: 896 },
  { name: 'NVIDIA RTX 5070 · 12 GB', vramGb: 12, bandwidth: 672 },
  { name: 'NVIDIA RTX 5060 Ti · 16 GB', vramGb: 16, bandwidth: 448 },
  { name: 'NVIDIA RTX 4090 · 24 GB', vramGb: 24, bandwidth: 1008 },
  { name: 'NVIDIA RTX 4080 · 16 GB', vramGb: 16, bandwidth: 717 },
  { name: 'NVIDIA RTX 4070 · 12 GB', vramGb: 12, bandwidth: 504 },
  { name: 'NVIDIA RTX 4060 · 8 GB', vramGb: 8, bandwidth: 272 },
  { name: 'NVIDIA RTX 3090 · 24 GB', vramGb: 24, bandwidth: 936 },
  { name: 'NVIDIA RTX 3080 · 10 GB', vramGb: 10, bandwidth: 760 },
  { name: 'NVIDIA RTX 3060 · 12 GB', vramGb: 12, bandwidth: 360 },
  { name: 'Apple M4 Max · 64 GB unified', vramGb: 64, bandwidth: 546, unified: true },
  { name: 'Apple M4 Pro · 24 GB unified', vramGb: 24, bandwidth: 273, unified: true },
  { name: 'Apple M4 · 16 GB unified', vramGb: 16, bandwidth: 120, unified: true },
  { name: 'No graphics card', vramGb: 0, bandwidth: 0 },
];

const GPU_RESERVED_GB = 2;
const KV_FACTOR = 0.5; // the context cache kept at 8 bits
const RAM_RESERVED_GB = 8;
const OVERHEAD_GB = 0.6;
const GPU_EFF = 0.75;
const RAM_EFF = 0.6;
const SPLIT_PENALTY = 0.8;
const MOE_EFF = 0.5;
export const CONTEXT = 16384;

export function fit(gpu: Gpu, ramGb: number, m: Model, context = CONTEXT): Fit {
  const needGb = Math.round((m.weightsGb + (m.kvKb * context * KV_FACTOR) / 1024 / 1024 + OVERHEAD_GB) * 10) / 10;
  // Apple's unified memory is shared with the system: about 70% of it is usable for a model.
  const gpuFree = gpu.unified ? gpu.vramGb * 0.7 : Math.max(0, gpu.vramGb - GPU_RESERVED_GB);
  const ramFree = gpu.unified ? 0 : Math.max(0, ramGb - RAM_RESERVED_GB);
  const share = needGb <= gpuFree ? 1 : gpuFree / needGb;
  const where = share === 1 ? 'gpu' : needGb > gpuFree + ramFree ? 'no' : share > 0 ? 'split' : 'cpu';
  if (where === 'no') return { model: m, needGb, where, share: 0, tps: null };
  const gbw = (gpu.bandwidth || 400) * GPU_EFF;
  const rbw = ((5600 * 8 * 2) / 1000) * RAM_EFF;
  const seconds = (share * m.activeGb) / gbw + ((1 - share) * m.activeGb) / rbw;
  let tps = 1 / seconds;
  if (where === 'split') tps *= SPLIT_PENALTY;
  if (m.moe) tps *= MOE_EFF;
  return { model: m, needGb, where, share, tps: Math.round(tps) };
}

export const WHERE_LABEL: Record<Fit['where'], string> = {
  gpu: 'All on the card',
  split: 'Card + memory',
  cpu: 'Processor only',
  no: "Won't fit",
};
