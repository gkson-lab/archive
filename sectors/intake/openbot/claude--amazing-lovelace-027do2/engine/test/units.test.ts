import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chunk, kindOf, pdfText, prepare, relevant } from '../src/attachments.ts';
import { repair } from '../src/chat.ts';
import { Config } from '../src/config.ts';
import { Store } from '../src/db.ts';
import { parseQueries } from '../src/deepsearch.ts';
import { CATALOG, fit, type Hardware } from '../src/hardware.ts';
import { Memory } from '../src/memory.ts';
import { claudeParams, echoable, toClaude } from '../src/models/anthropic.ts';
import { permission, Roles } from '../src/roles.ts';
import { inside } from '../src/tools/files.ts';
import { exposedName } from '../src/tools/mcp.ts';
import { toEntry } from '../src/tools/registry.ts';
import { cleanEnv, runCommand } from '../src/tools/shell.ts';
import { isPrivate, readPage, strip } from '../src/tools/web.ts';
import { Secrets } from '../src/secrets.ts';
import { bagOfWords } from './helpers.ts';

describe('Claude requests', () => {
  const base = { baseUrl: 'https://api.anthropic.com', apiKey: 'k', timeoutMs: 1000, messages: [{ role: 'system' as const, content: 'sys' }, { role: 'user' as const, content: 'hi' }] };
  const tools = [{ type: 'function' as const, function: { name: 'web_search', description: 'search', parameters: { type: 'object', properties: {} } } }];

  test('current models think adaptively, with effort from Think and no sampling settings', () => {
    const p: any = claudeParams({ ...base, model: 'claude-opus-5-5', think: 'high', tools });
    expect(p.thinking).toEqual({ type: 'adaptive', display: 'summarized', block_binding: { prefix_mismatch_behavior: 'drop_block' } });
    expect(p.output_config).toEqual({ effort: 'high' });
    expect(p.betas).toEqual(['thinking-binding-controls-2026-08-01', 'server-side-fallback-2026-07-01']);
    expect(p.fallbacks).toBe('default');
    expect(p.temperature).toBeUndefined();
    expect(p.tools[0].eager_input_streaming).toBe(true);
    expect(p.system).toBe('sys');
    expect(p.cache_control).toEqual({ type: 'ephemeral' });
  });

  test('Think off is the least effort; the last step offers no tool calls', () => {
    const p: any = claudeParams({ ...base, model: 'claude-sonnet-5-5', think: 'off', tools, toolChoice: 'none' });
    expect(p.output_config).toEqual({ effort: 'low' });
    expect(p.tool_choice).toEqual({ type: 'none' });
  });

  test('older models take a thinking budget, and none when Think is off', () => {
    const on: any = claudeParams({ ...base, model: 'claude-sonnet-4-5', think: 'medium' });
    expect(on.thinking).toEqual({ type: 'enabled', budget_tokens: 8192 });
    expect(on.betas).toBeUndefined();
    const off: any = claudeParams({ ...base, model: 'claude-sonnet-4-5', think: 'off' });
    expect(off.thinking).toBeUndefined();
  });

  test('all of a step’s tool results go back in one message', () => {
    const { messages } = toClaude([
      { role: 'user', content: 'go' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'a', type: 'function', function: { name: 't', arguments: '{}' } }, { id: 'b', type: 'function', function: { name: 't', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'a', content: 'one' },
      { role: 'tool', tool_call_id: 'b', content: 'two' },
    ]);
    expect(messages).toHaveLength(3);
    expect((messages[2]!.content as any[]).map((b) => b.tool_use_id)).toEqual(['a', 'b']);
  });

  test('after a fallback block only the text before it is sent back', () => {
    const blocks: any[] = [{ type: 'thinking', thinking: 'x', signature: 's' }, { type: 'text', text: 'partial' }, { type: 'fallback' }, { type: 'text', text: 'final' }];
    expect(echoable(blocks).map((b: any) => b.type)).toEqual(['text', 'fallback', 'text']);
  });
});

describe('agents', () => {
  const setup = () => {
    const config = new Config(null);
    const store = new Store();
    return { roles: new Roles({ config, store }), config };
  };

  test('a connector without its own permission follows the connectors setting; unset means ask', () => {
    const role = { permissions: { connectors: 'allow' as const, 'connector:github': 'deny' as const } };
    expect(permission(role, 'connector:github')).toBe('deny');
    expect(permission(role, 'connector:notion')).toBe('allow');
    expect(permission({ permissions: {} }, 'shell')).toBe('ask');
  });

  test('changing a built-in agent keeps it built in, and deleting resets it', () => {
    const { roles } = setup();
    roles.save({ ...roles.get('coder')!, name: 'Coder Max' });
    expect(roles.get('coder')).toMatchObject({ name: 'Coder Max', builtin: true, changed: true });
    expect(roles.remove('coder')).toBe('reset');
    expect(roles.get('coder')).toMatchObject({ name: 'Coder', changed: false });
  });

  test('imports a role file from the website', () => {
    const { roles } = setup();
    const a = roles.importYaml('name: Coder\nmodel: qwen3:14b\npersona: Fun\npermissions:\n  web: allow\n  shell: deny\n');
    expect(a.id).toBe('coder-2');
    expect(a.model).toBe('ollama/qwen3:14b');
    expect(a.persona).toBe('fun');
    expect(a.builtin).toBe(false);
    const b = roles.importYaml('name: Night Owl\nmodel: undefined\n');
    expect(b.id).toBe('night-owl');
    expect(b.model).toBeUndefined();
    expect(() => roles.importYaml('just: [broken')).toThrow('not valid YAML');
  });
});

describe('memory', () => {
  const setup = (embed = true) => {
    const store = new Store();
    return new Memory({ store, embed: async (texts) => (embed ? texts.map(bagOfWords) : null) });
  };

  test('an agent reads its own memory and the shared one, never another agent’s', async () => {
    const m = setup();
    await m.save('coder', 'Coder secret: the build uses cargo.', null);
    await m.save('writer', 'Writer secret: sign off with cheers.', null);
    await m.save('shared', 'The person is called Sam.', null);
    const texts = (await m.recall('coder', 'secret build person')).map((r) => r.text);
    expect(texts).toContain('Coder secret: the build uses cargo.');
    expect(texts).toContain('The person is called Sam.');
    expect(texts.join()).not.toContain('Writer');
    expect(m.readable('coder').map((r) => r.scope).sort()).toEqual(['coder', 'shared']);
  });

  test('saving the same fact again updates it instead of repeating it', async () => {
    const m = setup();
    await m.save('shared', 'Likes green tea.', 'c1');
    const again = await m.save('shared', 'likes green tea.', 'c2');
    expect(again.updated).toBe(true);
    expect(m.list('shared')).toHaveLength(1);
  });

  test('promote moves a private memory to the shared one', async () => {
    const m = setup(false);
    const { row } = await m.save('planner', 'Deadline is March 3.', null);
    expect(m.promote(row.id).scope).toBe('shared');
    expect((await m.recall('writer', 'deadline')).map((r) => r.text)).toEqual(['Deadline is March 3.']);
  });

  test('recall works without embeddings by matching words', async () => {
    const m = setup(false);
    for (let i = 0; i < 12; i++) await m.save('shared', `Unrelated fact number ${i} about gardening.`, null);
    await m.save('shared', 'The car is a blue Volvo.', null);
    const found = await m.recall('openbot', 'what colour is the car?');
    expect(found[0]!.text).toBe('The car is a blue Volvo.');
  });
});

describe('files stay inside the agent’s folders', () => {
  test('relative and absolute paths inside are fine; outside, and through links, are refused', async () => {
    const root = mkdtempSync(join(tmpdir(), 'openbot-root-'));
    const outside = mkdtempSync(join(tmpdir(), 'openbot-out-'));
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'src', 'a.txt'), 'a');
    symlinkSync(outside, join(root, 'escape'));
    expect(await inside([root], 'src/a.txt')).toEndWith(join('src', 'a.txt'));
    expect(await inside([root], 'src/new/file.txt')).toEndWith(join('src', 'new', 'file.txt'));
    await expect(inside([root], '../etc/passwd')).rejects.toThrow('outside');
    await expect(inside([root], outside)).rejects.toThrow('outside');
    await expect(inside([root], 'escape/secret.txt')).rejects.toThrow('outside');
    await expect(inside([], 'a')).rejects.toThrow('no folders');
  });

  test('commands run in the folder, without openbot’s keys, and stop at the time limit', async () => {
    process.env.OPENBOT_TEST_API_KEY = 'secret-value';
    expect(cleanEnv().OPENBOT_TEST_API_KEY).toBeUndefined();
    delete process.env.OPENBOT_TEST_API_KEY;
    const dir = mkdtempSync(join(tmpdir(), 'openbot-sh-'));
    if (process.platform !== 'win32') {
      const r = await runCommand('pwd && echo out && echo err 1>&2 && exit 3', dir, 10, new AbortController().signal);
      expect(r.code).toBe(3);
      expect(r.output).toContain('out');
      expect(r.output).toContain('err');
      const slow = await runCommand('sleep 5', dir, 1, new AbortController().signal);
      expect(slow.timedOut).toBe(true);
    }
  });
});

describe('the web', () => {
  test('private and local addresses are never read for a model', async () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.4', '172.20.0.1', '169.254.169.254', '::1', 'fd00::1']) expect(isPrivate(ip)).toBe(true);
    expect(isPrivate('93.184.216.34')).toBe(false);
    const secrets = new Secrets();
    await expect(readPage('http://127.0.0.1:8080/admin', { secrets }, new AbortController().signal)).rejects.toThrow('private network');
    await expect(readPage('http://router.lan/', { secrets, resolveHost: async () => '192.168.1.1' }, new AbortController().signal)).rejects.toThrow('private network');
    await expect(readPage('file:///etc/passwd', { secrets }, new AbortController().signal)).rejects.toThrow('http');
  });

  test('pages become plain text', () => {
    expect(strip('<p>Hi <b>there</b></p><script>evil()</script> &amp; bye')).toBe('Hi there & bye');
  });

  test('search queries are read from whatever the model wrote', () => {
    expect(parseQueries('Here are the queries:\n1. "rust async runtime"\n- tokio vs async-std\n\n3) rust executors 2026', 'q')).toEqual(['rust async runtime', 'tokio vs async-std', 'rust executors 2026']);
    expect(parseQueries('', 'the question')).toEqual(['the question']);
  });
});

describe('attachments', () => {
  test('knows what each file is', () => {
    expect(kindOf('a.png', 'image/png')).toBe('image');
    expect(kindOf('scan.PDF', '')).toBe('pdf');
    expect(kindOf('main.rs', '')).toBe('text');
    expect(kindOf('Dockerfile', '')).toBe('text');
    expect(kindOf('app.exe', 'application/x-msdownload')).toBe('other');
  });

  test('a long text keeps its opening and the parts most related to the question', () => {
    const text = Array.from({ length: 60 }, (_, i) => (i === 41 ? 'The secret launch code is tangerine.' : `Paragraph ${i} talks about weather and clouds in general terms.`)).join('\n\n');
    const r = relevant(text, 'what is the launch code?', 600);
    expect(r.text).toContain('tangerine');
    expect(r.text).toContain('Paragraph 0');
    expect(r.shown).toBeLessThan(r.total);
    expect(chunk('a'.repeat(4000), 1500).every((c) => c.length <= 1500)).toBe(true);
  });

  test('reads the text of a PDF', async () => {
    const r = await pdfText(minimalPdf('Hello from a PDF'));
    expect(r.pages).toBe(1);
    expect(r.text).toContain('Hello from a PDF');
    const p = await prepare([{ name: 'doc.pdf', mime: 'application/pdf', data: Buffer.from(minimalPdf('Quarterly numbers are up')).toString('base64') }], { question: 'numbers', vision: false, describe: null, budget: 5000 });
    expect(p.context).toContain('Quarterly numbers are up');
    expect(p.files[0]!.kind).toBe('pdf');
  });
});

describe('connectors', () => {
  test('tool names fit what models accept', () => {
    expect(exposedName('home-assistant', 'turn on.light')).toBe('home_assistant__turn_on_light');
    expect(exposedName('x', 'y'.repeat(100))).toHaveLength(64);
  });

  test('registry entries become connectors', () => {
    const npm = toEntry({
      server: {
        name: 'io.github.example/weather-mcp',
        description: 'Weather forecasts',
        version: '1.2.0',
        packages: [{ registryType: 'npm', identifier: '@example/weather-mcp', version: '1.2.0', transport: { type: 'stdio' }, environmentVariables: [{ name: 'WEATHER_KEY', isSecret: true, isRequired: true, description: 'API key' }] }],
      },
    })!;
    expect(npm.connector).toMatchObject({ id: 'weather', transport: 'stdio', command: 'npx', args: ['-y', '@example/weather-mcp@1.2.0'], env: { WEATHER_KEY: '{secret:connector:weather:WEATHER_KEY}' }, source: 'registry' });
    expect(npm.asks[0]).toMatchObject({ name: 'WEATHER_KEY', secret: true, required: true });
    const remote = toEntry({ name: 'com.example/notes', remotes: [{ type: 'streamable-http', url: 'https://mcp.example.com/mcp' }] })!;
    expect(remote.connector).toMatchObject({ transport: 'http', url: 'https://mcp.example.com/mcp', auth: 'oauth' });
    const py = toEntry({ name: 'x/mcp-server-time', packages: [{ registryType: 'pypi', identifier: 'mcp-server-time', version: '0.6.2' }] })!;
    expect(py.connector).toMatchObject({ id: 'time', command: 'uvx', args: ['mcp-server-time@0.6.2'] });
    expect(toEntry({ name: 'x/y', packages: [{ registryType: 'nuget', identifier: 'z' }] })).toBeNull();
  });
});

describe('hardware', () => {
  const card = (vramGb: number, name = 'NVIDIA GeForce RTX 4060'): Hardware => ({ gpu: { name, vramGb, bandwidthGbs: 272, unified: false }, ramGb: 32, ramMts: 5600, cpu: 'x', os: 'linux' });
  const model = (id: string) => CATALOG.find((m) => m.id === id)!;

  test('an 8 GB card runs Qwen3 4B on the card, and gpt-oss 20B only split', () => {
    expect(fit(card(8), model('qwen3:4b-instruct'), 8192).verdict).toBe('fits');
    const oss = fit(card(8), model('gpt-oss:20b'), 8192);
    expect(oss.where).toBe('split');
    expect(oss.verdict).toBe('slow');
  });

  test('a 24 GB card fits gpt-oss 20B; no card means slow or no', () => {
    expect(fit(card(24, 'NVIDIA GeForce RTX 4090'), model('gpt-oss:20b'), 16384).verdict).toBe('fits');
    const none: Hardware = { gpu: null, ramGb: 8, ramMts: null, cpu: 'x', os: 'linux' };
    expect(fit(none, model('qwen3:32b'), 8192).verdict).toBe('no');
  });

  test('Apple Silicon counts unified memory once', () => {
    const mac: Hardware = { gpu: { name: 'Apple M4 Pro', vramGb: 33.6, bandwidthGbs: 273, unified: true }, ramGb: 48, ramMts: null, cpu: 'Apple M4 Pro', os: 'darwin' };
    expect(fit(mac, model('qwen3:30b'), 16384).where).toBe('gpu');
    expect(fit(mac, { weightsGb: 40, activeGb: 40, kvKb: 100, moe: false }, 8192).verdict).toBe('no');
  });
});

describe('conversation repair', () => {
  test('a tool call without an answer gets one, and a stray answer is dropped', () => {
    const fixed = repair([
      { role: 'user', content: 'go' },
      { role: 'tool', tool_call_id: 'stray', content: 'x' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'a', type: 'function', function: { name: 't', arguments: '{}' } }] },
      { role: 'user', content: 'next' },
    ]);
    expect(fixed.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'user']);
    expect(fixed[2]).toMatchObject({ tool_call_id: 'a' });
  });
});

/** A one-page PDF with a line of text, built by hand with a correct cross-reference table. */
function minimalPdf(text: string): Uint8Array {
  const stream = `BT /F1 18 Tf 72 720 Td (${text}) Tj ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}
