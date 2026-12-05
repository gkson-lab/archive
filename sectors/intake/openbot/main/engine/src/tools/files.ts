// Reading and writing files, only inside the folders you gave the agent. Every path is resolved to where it really
// points (following links) before it is used, so a link inside a folder can't lead an agent out of it.
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import type { Role } from '../roles.ts';
import { cut } from '../util.ts';
import type { Tool } from './types.ts';

const SKIP = new Set(['node_modules', '.git', 'target', 'dist', 'build', '.next', '.venv', 'venv', '__pycache__', '.cache']);
const hasFolders = (role: Role) => role.folders.length > 0;

/** Where a path really is, if it is inside one of the agent's folders. Paths may be relative to the first folder. */
export async function inside(folders: string[], path: string): Promise<string> {
  if (!folders.length) throw new Error('This agent has no folders. Add one in Agents, Folders.');
  const roots = await Promise.all(folders.map((f) => realpath(f).catch(() => resolve(f))));
  const wanted = isAbsolute(path) ? resolve(path) : resolve(roots[0]!, path);
  // A file that doesn't exist yet is checked through the nearest folder above it that does.
  let probe = wanted;
  let tail = '';
  while (!existsSync(probe)) {
    const up = dirname(probe);
    if (up === probe) break;
    tail = tail ? join(basename(probe), tail) : basename(probe);
    probe = up;
  }
  const real = join(await realpath(probe).catch(() => probe), tail);
  if (!roots.some((r) => real === r || real.startsWith(r.endsWith(sep) ? r : r + sep)))
    throw new Error(`${path} is outside this agent's folders (${folders.join(', ')}).`);
  return real;
}

const shown = (folders: string[], p: string): string => {
  for (const f of folders) {
    const r = relative(resolve(f), p);
    if (!r.startsWith('..') && !isAbsolute(r)) return r || '.';
  }
  return p;
};

function looksBinary(buf: Uint8Array): boolean {
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}

export const listFiles = (): Tool<{ path?: string; depth?: number }> => ({
  name: 'list_files',
  description: "List the files and folders in one of your folders. Paths are relative to your first folder unless they're absolute.",
  schema: z.object({ path: z.string().optional(), depth: z.number().int().min(1).max(4).optional() }),
  capability: 'files',
  available: hasFolders,
  summary: (a) => `List ${a.path ?? 'the folder'}`,
  run: async ({ path = '.', depth = 2 }, ctx) => {
    const root = await inside(ctx.role.folders, path);
    const lines: string[] = [];
    const walk = async (dir: string, level: number) => {
      const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
      for (const e of entries) {
        if (lines.length >= 300) return;
        const p = join(dir, e.name);
        if (e.isDirectory()) {
          lines.push(`${'  '.repeat(level)}${e.name}/`);
          if (level + 1 < depth && !SKIP.has(e.name)) await walk(p, level + 1);
        } else {
          const size = (await stat(p).catch(() => null))?.size ?? 0;
          lines.push(`${'  '.repeat(level)}${e.name} (${size < 1024 ? `${size} B` : `${Math.round(size / 1024)} KB`})`);
        }
      }
    };
    await walk(root, 0);
    return `${shown(ctx.role.folders, root)}:\n${lines.join('\n') || '(empty)'}${lines.length >= 300 ? '\n[only the first 300 entries]' : ''}`;
  },
});

export const readFileTool = (): Tool<{ path: string; from_line?: number; lines?: number }> => ({
  name: 'read_file',
  description: 'Read a text file in one of your folders. Long files: read them in parts with from_line and lines.',
  schema: z.object({ path: z.string().min(1), from_line: z.number().int().min(1).optional(), lines: z.number().int().min(1).max(4000).optional() }),
  capability: 'files',
  available: hasFolders,
  summary: (a) => `Read ${a.path}`,
  run: async ({ path, from_line = 1, lines = 800 }, ctx) => {
    const real = await inside(ctx.role.folders, path);
    const buf = await readFile(real);
    if (looksBinary(buf)) return `${path} is not a text file (${buf.length.toLocaleString('en-US')} bytes).`;
    const all = new TextDecoder().decode(buf).split('\n');
    const part = all.slice(from_line - 1, from_line - 1 + lines);
    const numbered = part.map((l, i) => `${String(from_line + i).padStart(5)}  ${l}`).join('\n');
    const more = from_line - 1 + lines < all.length ? `\n[lines ${from_line}-${from_line + part.length - 1} of ${all.length}; read on with from_line]` : '';
    return cut(numbered, 60000) + more;
  },
});

export const writeFileTool = (): Tool<{ path: string; content: string }> => ({
  name: 'write_file',
  description: 'Create a file, or replace a whole file, in one of your folders. To change part of a file, use edit_file.',
  schema: z.object({ path: z.string().min(1), content: z.string().max(400000) }),
  capability: 'files',
  available: hasFolders,
  summary: (a) => `Write ${a.path} (${a.content.split('\n').length} lines)`,
  run: async ({ path, content }, ctx) => {
    const real = await inside(ctx.role.folders, path);
    const existed = existsSync(real);
    await mkdir(dirname(real), { recursive: true });
    await writeFile(real, content);
    return `${existed ? 'Replaced' : 'Created'} ${shown(ctx.role.folders, real)} (${content.split('\n').length} lines).`;
  },
});

export const editFileTool = (): Tool<{ path: string; find: string; replace: string }> => ({
  name: 'edit_file',
  description: 'Change part of a file: replaces the text `find`, which must appear exactly once, with `replace`.',
  schema: z.object({ path: z.string().min(1), find: z.string().min(1), replace: z.string() }),
  capability: 'files',
  available: hasFolders,
  summary: (a) => `Edit ${a.path}`,
  run: async ({ path, find, replace }, ctx) => {
    const real = await inside(ctx.role.folders, path);
    const text = await readFile(real, 'utf8');
    const count = text.split(find).length - 1;
    if (count === 0) return `The text to find is not in ${path}. Read the file again and copy the text exactly.`;
    if (count > 1) return `The text to find appears ${count} times in ${path}. Include more of the lines around it so it appears once.`;
    await writeFile(real, text.replace(find, () => replace));
    return `Edited ${shown(ctx.role.folders, real)}.`;
  },
});

export const searchFiles = (): Tool<{ text: string; path?: string }> => ({
  name: 'search_files',
  description: 'Find the lines that contain some text in the files of one of your folders (case is ignored).',
  schema: z.object({ text: z.string().min(2).max(200), path: z.string().optional() }),
  capability: 'files',
  available: hasFolders,
  summary: (a) => `Search the files for "${a.text}"`,
  run: async ({ text, path = '.' }, ctx) => {
    const root = await inside(ctx.role.folders, path);
    const needle = text.toLowerCase();
    const hits: string[] = [];
    let files = 0;
    const walk = async (dir: string) => {
      for (const e of await readdir(dir, { withFileTypes: true })) {
        if (hits.length >= 100 || files >= 3000) return;
        const p = join(dir, e.name);
        if (e.isDirectory()) {
          if (!SKIP.has(e.name) && !e.name.startsWith('.')) await walk(p);
          continue;
        }
        files++;
        const s = await stat(p).catch(() => null);
        if (!s || s.size > 1_000_000) continue;
        const buf = await readFile(p).catch(() => null);
        if (!buf || looksBinary(buf)) continue;
        new TextDecoder().decode(buf).split('\n').forEach((line, i) => {
          if (hits.length < 100 && line.toLowerCase().includes(needle)) hits.push(`${shown(ctx.role.folders, p)}:${i + 1}: ${line.trim().slice(0, 200)}`);
        });
      }
    };
    const s = await stat(root);
    if (s.isDirectory()) await walk(root);
    return hits.length ? hits.join('\n') + (hits.length >= 100 ? '\n[first 100 matches]' : '') : `No lines contain "${text}".`;
  },
});

export const fileTools = (): Tool[] => [listFiles(), readFileTool(), searchFiles(), writeFileTool(), editFileTool()];
