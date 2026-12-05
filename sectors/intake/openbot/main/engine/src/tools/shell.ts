// Running commands, only inside the agent's folders. The command runs in the system shell with openbot's own keys
// removed from its environment, stops after a time limit, and its output is cut to a readable length.
import { spawn } from 'node:child_process';
import { z } from 'zod';
import type { Role } from '../roles.ts';
import { inside } from './files.ts';
import type { Tool } from './types.ts';

const SECRETISH = /KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|OPENBOT/i;

/** Output beyond this many characters keeps its start and its end, where errors usually are. */
const MAX_OUTPUT = 16000;

function clip(text: string): string {
  if (text.length <= MAX_OUTPUT) return text;
  const half = MAX_OUTPUT / 2;
  return `${text.slice(0, half)}\n[... ${(text.length - MAX_OUTPUT).toLocaleString('en-US')} characters left out ...]\n${text.slice(-half)}`;
}

export function cleanEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && !SECRETISH.test(k)) out[k] = v;
  return out;
}

export async function runCommand(command: string, cwd: string, timeoutS: number, signal: AbortSignal): Promise<{ code: number | null; output: string; timedOut: boolean }> {
  const win = process.platform === 'win32';
  const child = spawn(win ? (process.env.ComSpec ?? 'cmd.exe') : '/bin/sh', win ? ['/d', '/s', '/c', command] : ['-c', command], {
    cwd,
    env: cleanEnv(),
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    // Its own process group, so stopping it also stops whatever it started.
    detached: !win,
  });
  let output = '';
  const add = (b: Buffer) => {
    if (output.length < MAX_OUTPUT * 8) output += b.toString('utf8');
  };
  child.stdout.on('data', add);
  child.stderr.on('data', add);
  let timedOut = false;
  const kill = () => {
    try {
      if (!win && child.pid) process.kill(-child.pid, 'SIGKILL');
      else child.kill('SIGKILL');
    } catch {
      /* already gone */
    }
  };
  const timer = setTimeout(() => ((timedOut = true), kill()), timeoutS * 1000);
  const onAbort = () => kill();
  signal.addEventListener('abort', onAbort, { once: true });
  const code = await new Promise<number | null>((done) => {
    child.on('close', (c) => done(c));
    child.on('error', (e) => ((output += `\n${e.message}`), done(null)));
  });
  clearTimeout(timer);
  signal.removeEventListener('abort', onAbort);
  return { code, output: clip(output.trim()), timedOut };
}

export const shellTool = (): Tool<{ command: string; cwd?: string; timeout_s?: number }> => ({
  name: 'run_command',
  description: `Run a command in the ${process.platform === 'win32' ? 'Windows command prompt' : 'system shell'}, inside one of your folders (your first folder unless you give cwd). Returns its output and exit code. Use it for builds, tests and git.`,
  schema: z.object({ command: z.string().min(1).max(4000), cwd: z.string().optional(), timeout_s: z.number().int().min(1).max(600).optional() }),
  capability: 'shell',
  available: (role: Role) => role.folders.length > 0,
  summary: (a) => `Run \`${a.command.length > 200 ? `${a.command.slice(0, 200)}…` : a.command}\`${a.cwd ? ` in ${a.cwd}` : ''}`,
  run: async ({ command, cwd = '.', timeout_s = 120 }, ctx) => {
    const dir = await inside(ctx.role.folders, cwd);
    const r = await runCommand(command, dir, timeout_s, ctx.signal);
    if (ctx.signal.aborted) return 'Stopped.';
    const head = r.timedOut ? `Stopped after ${timeout_s} s without finishing.` : `Exit code ${r.code ?? 'unknown'}.`;
    return `${head}\n${r.output || '(no output)'}`;
  },
});
