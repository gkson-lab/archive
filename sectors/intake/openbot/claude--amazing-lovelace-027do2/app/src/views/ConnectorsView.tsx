// Connectors: model keys for GPT, Claude and OpenRouter, and services agents can use through MCP. Keys go to the
// OS keychain (in the desktop app) and only ever to their own service. The catalog searches the official MCP
// registry; what it finds is marked "from the registry" because openbot hasn't checked it.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api.ts';
import { cx } from '../lib/format.ts';
import { ask, fail, refreshConnectors, refreshModels, setState, toast, useApp } from '../lib/store.ts';
import { inTauri, openUrl, pickFile, pickFolder, setSecret } from '../lib/tauri.ts';
import type { CatalogEntry, Connector, ConnectorStatus } from '../lib/types.ts';
import { Glyph } from '../components/icons.tsx';
import { Button, Chip, Dialog, Dot, Empty, Field, inputCls, rowsCls, Screen, Section, Spinner, Switch } from '../components/ui.tsx';

const putSecret = async (name: string, value: string | null) => {
  await api(`/secrets/${encodeURIComponent(name)}`, value ? { method: 'PUT', json: { value } } : { method: 'DELETE' });
};
export const storeSecret = (name: string, value: string | null) => setSecret(name, value, putSecret);

const KEYS: { name: string; label: string; about: string; url: string; placeholder: string }[] = [
  { name: 'openai', label: 'OpenAI', about: 'GPT models in the model picker', url: 'https://platform.openai.com/api-keys', placeholder: 'sk-…' },
  { name: 'anthropic', label: 'Anthropic', about: 'Claude models in the model picker', url: 'https://console.anthropic.com/settings/keys', placeholder: 'sk-ant-…' },
  { name: 'openrouter', label: 'OpenRouter', about: 'Hundreds of hosted models through one key', url: 'https://openrouter.ai/keys', placeholder: 'sk-or-…' },
  { name: 'brave', label: 'Brave Search', about: 'Better web search for DeepSearch and agents (otherwise DuckDuckGo)', url: 'https://brave.com/search/api/', placeholder: 'BSA…' },
];

const STATUS: Record<ConnectorStatus, { label: string; tone: 'ok' | 'warn' | 'bad' | 'off' | 'busy' }> = {
  off: { label: 'Off', tone: 'off' },
  connecting: { label: 'Connecting', tone: 'busy' },
  ready: { label: 'Ready', tone: 'ok' },
  'needs-key': { label: 'Needs a key', tone: 'warn' },
  'needs-sign-in': { label: 'Needs you to sign in', tone: 'warn' },
  error: { label: "Couldn't connect", tone: 'bad' },
};

function KeyRow({ k, set, onChanged }: { k: (typeof KEYS)[number]; set: boolean; onChanged: () => void }) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (v: string | null) => {
    setBusy(true);
    try {
      await storeSecret(k.name, v);
      setValue('');
      toast(v ? `${k.label} key saved${inTauri ? ' in your keychain' : ''}.` : `${k.label} key removed.`);
      onChanged();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-3 py-4">
      <div className="min-w-[200px] flex-1">
        <div className="flex items-center gap-2.5">
          <span className="text-[15px] font-medium">{k.label}</span>
          {set && (
            <span className="inline-flex items-center gap-1 font-mono text-[11.5px] text-allow">
              <Glyph name="check" size={12} strokeWidth={2.2} /> key set
            </span>
          )}
        </div>
        <div className="mt-0.5 text-[13px] text-muted">
          {k.about} ·{' '}
          <button type="button" onClick={() => void openUrl(k.url)} className="text-accent-text hover:underline">
            Get a key
          </button>
        </div>
      </div>
      <div className="flex items-end gap-2">
        <input type="password" autoComplete="off" spellCheck={false} className={cx(inputCls, 'w-[220px] font-mono text-[14px]')} placeholder={set ? 'Replace the key' : k.placeholder} value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && value.trim() && void save(value.trim())} aria-label={`${k.label} key`} />
        <Button size="sm" disabled={busy || !value.trim()} onClick={() => void save(value.trim())}>
          Save
        </Button>
        {set && (
          <Button size="sm" kind="ghost" disabled={busy} onClick={() => void save(null)}>
            Remove
          </Button>
        )}
      </div>
    </div>
  );
}

function SecretInput({ name, label, help }: { name: string; label: string; help?: string }) {
  const [value, setValue] = useState('');
  return (
    <div className="flex flex-wrap items-end gap-3">
      <Field label={label} hint={help} className="min-w-[240px] flex-1">
        <input type="password" autoComplete="off" spellCheck={false} className={cx(inputCls, 'font-mono text-[14px]')} value={value} onChange={(e) => setValue(e.target.value)} />
      </Field>
      <Button
        size="sm"
        disabled={!value.trim()}
        onClick={async () => {
          try {
            await storeSecret(name, value.trim());
            setValue('');
            toast(`${label} saved.`);
            setTimeout(() => void refreshConnectors().catch(() => {}), 400);
          } catch (e) {
            fail(e);
          }
        }}
      >
        Save
      </Button>
    </div>
  );
}

function ConnectorRow({ c }: { c: Connector }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const s = STATUS[c.status];
  const usesFolders = c.args.some((a) => a.includes('{folders}'));
  const usesFile = c.args.some((a) => a.includes('{file}'));

  const patch = async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      await api(`/connectors/${c.id}`, { method: 'PATCH', json: body });
      await refreshConnectors();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const connect = async () => {
    setBusy(true);
    try {
      await api(`/connectors/${c.id}/connect`, { method: 'POST' });
      await refreshConnectors();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const signIn = async () => {
    try {
      const { url } = await api<{ url: string }>(`/connectors/${c.id}/sign-in`);
      await openUrl(url);
      toast(`Finish signing in to ${c.name} in your browser, then come back.`);
    } catch (e) {
      fail(e);
    }
  };
  const remove = async () => {
    if (!(await ask({ title: `Remove ${c.name}?`, text: 'Its setup is removed. Keys you saved for it stay in your keychain until you remove them.', ok: 'Remove', danger: true }))) return;
    try {
      await api(`/connectors/${c.id}`, { method: 'DELETE' });
      await refreshConnectors();
    } catch (e) {
      fail(e);
    }
  };

  const missing = c.missing.filter((n) => !n.endsWith(':oauth'));
  return (
    <div className="py-4">
      <div className="flex items-center gap-4">
        <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          <div className="flex flex-wrap items-baseline gap-x-2.5">
            <span className="text-[15px] font-medium">{c.name}</span>
            <span className="font-mono text-[11.5px] text-faint">{c.category}</span>
            {c.source === 'registry' && <span className="font-mono text-[11.5px] text-faint">· from the registry, not checked</span>}
            {c.source === 'custom' && <span className="font-mono text-[11.5px] text-faint">· yours</span>}
          </div>
          <div className="mt-0.5 truncate text-[13px] text-muted">{c.about}</div>
        </button>
        {c.enabled && (
          <span className="hidden items-center gap-2 text-[12.5px] text-muted sm:inline-flex">
            {c.status === 'connecting' ? <Spinner size={11} /> : <Dot tone={s.tone} />}
            {s.label}
            {c.status === 'ready' && c.tools.length > 0 && <span className="font-mono text-[11.5px] text-faint">· {c.tools.length} tools</span>}
          </span>
        )}
        <Switch on={c.enabled} label={c.enabled ? `Turn off ${c.name}` : `Turn on ${c.name}`} disabled={busy} onChange={(v) => void patch({ enabled: v })} />
        <button type="button" onClick={() => setOpen((o) => !o)} aria-label={`Details for ${c.name}`} aria-expanded={open} className="grid size-8 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-ink">
          <Glyph name={open ? 'chevronDown' : 'chevronRight'} size={15} />
        </button>
      </div>

      {(open || (c.enabled && c.status !== 'ready' && c.status !== 'connecting')) && (
        <div className="mt-4 space-y-4 text-[13.5px]">
          {c.needs && <p className="text-muted">Needs {c.needs} on this PC.</p>}
          {c.enabled && c.status === 'error' && c.error && <p className="whitespace-pre-wrap break-words rounded-[12px] bg-surface px-3.5 py-2.5 font-mono text-[12px] text-muted shadow-[inset_0_0_0_1px_var(--line)]">{c.error}</p>}
          {c.enabled && c.status === 'needs-sign-in' && (
            <Button kind="primary" icon="external" onClick={() => void signIn()}>
              Sign in to {c.name}
            </Button>
          )}
          {missing.map((n) => (
            <SecretInput key={n} name={n} label={n === `connector:${c.id}` ? `${c.name} token` : n.split(':').pop()!} help={n === `connector:${c.id}` ? c.token_help : undefined} />
          ))}
          {usesFolders && (
            <div>
              <div className="label mb-2">Folders it can use</div>
              <div className="flex flex-wrap gap-1.5">
                {c.folders.map((p) => (
                  <span key={p} className="inline-flex h-8 items-center gap-1.5 rounded-full pl-3.5 pr-2 font-mono text-[12px] shadow-[inset_0_0_0_1px_var(--line-2)]">
                    {p}
                    <button type="button" aria-label={`Remove ${p}`} onClick={() => void patch({ folders: c.folders.filter((x) => x !== p) })} className="text-muted hover:text-ink">
                      <Glyph name="close" size={12} />
                    </button>
                  </span>
                ))}
                <Button
                  size="sm"
                  icon="folder"
                  onClick={async () => {
                    const p = await pickFolder();
                    if (p && !c.folders.includes(p)) void patch({ folders: [...c.folders, p] });
                  }}
                >
                  Add folder
                </Button>
              </div>
            </div>
          )}
          {usesFile && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="label">File</span>
              <span className="font-mono text-[12px] text-muted">{c.file || 'none yet'}</span>
              <Button
                size="sm"
                onClick={async () => {
                  const p = await pickFile();
                  if (p) void patch({ file: p });
                }}
              >
                Choose file
              </Button>
            </div>
          )}
          {c.tools.length > 0 && (
            <details>
              <summary className="cursor-pointer select-none text-muted hover:text-ink">What agents can do with it ({c.tools.length})</summary>
              <ul className="mt-2 space-y-1">
                {c.tools.map((t) => (
                  <li key={t.name}>
                    <span className="font-mono text-[12px]">{t.name}</span> <span className="text-muted">{t.description.split('\n')[0]?.slice(0, 160)}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
          <div className="flex flex-wrap gap-2">
            {c.enabled && (
              <Button size="sm" icon="retry" disabled={busy} onClick={() => void connect()}>
                Connect again
              </Button>
            )}
            {c.source !== 'pinned' && (
              <Button size="sm" kind="danger" icon="trash" onClick={() => void remove()}>
                Remove
              </Button>
            )}
          </div>
          <p className="text-[12.5px] text-muted">Agents use it according to their Connectors permission. Set it per agent in Agents.</p>
        </div>
      )}
    </div>
  );
}

function AddDialog({ entry, onClose }: { entry: CatalogEntry; onClose: () => void }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const c = entry.connector;
  const add = async () => {
    for (const a of entry.asks) if (a.required && !values[a.name]?.trim()) return toast(`${a.name} is needed.`, 'error');
    setBusy(true);
    try {
      const env = { ...c.env };
      const headers = { ...c.headers };
      for (const a of entry.asks) {
        const v = values[a.name]?.trim();
        if (!v || a.secret) continue;
        if (a.where === 'header') headers[a.name] = v;
        else env[a.name] = v;
      }
      const saved = await api<Connector>('/connectors', { method: 'POST', json: { ...c, env, headers } });
      for (const a of entry.asks) {
        const v = values[a.name]?.trim();
        if (v && a.secret) await storeSecret(`connector:${c.id}:${a.name}`, v);
      }
      await api(`/connectors/${saved.id}`, { method: 'PATCH', json: { enabled: true } });
      await refreshConnectors();
      toast(`${saved.name} added. Agents can use it once it says Ready.`);
      onClose();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title={`Add ${entry.title || c.name}`}
      footer={
        <>
          <Button kind="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button kind="primary" disabled={busy} onClick={() => void add()}>
            {busy ? <Spinner /> : null}Add and turn on
          </Button>
        </>
      }
    >
      <p className="text-[14px] leading-relaxed text-muted">{entry.description}</p>
      <div className="mt-4 rounded-[12px] bg-bg px-3.5 py-2.5 font-mono text-[12px] text-muted">{c.transport === 'stdio' ? `${c.command} ${c.args.join(' ')}` : c.url}</div>
      <p className="mt-3 flex items-start gap-2 text-[12.5px] text-ask">
        <Glyph name="warning" size={14} className="mt-0.5 shrink-0" />
        {c.transport === 'stdio' ? 'This runs a program from the registry on your PC. openbot hasn’t checked it; only add servers you trust.' : 'This connects to a server openbot hasn’t checked. Only add servers you trust.'}
      </p>
      {entry.asks.length > 0 && (
        <div className="mt-5 space-y-5">
          {entry.asks.map((a) => (
            <Field key={a.name} label={`${a.name}${a.required ? '' : ' (optional)'}`} hint={a.description || undefined}>
              <input type={a.secret ? 'password' : 'text'} autoComplete="off" spellCheck={false} className={cx(inputCls, 'font-mono')} value={values[a.name] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [a.name]: e.target.value }))} />
            </Field>
          ))}
        </div>
      )}
      {(entry.repository || entry.website) && (
        <button type="button" onClick={() => void openUrl((entry.repository || entry.website)!)} className="mt-4 inline-flex items-center gap-1 text-[13px] text-accent-text hover:underline">
          <Glyph name="external" size={13} /> See its source
        </button>
      )}
    </Dialog>
  );
}

function Catalog({ suggested }: { suggested: string[] }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<CatalogEntry[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState<CatalogEntry | null>(null);
  const search = async (term = q) => {
    if (term.trim().length < 2) return;
    setQ(term);
    setBusy(true);
    try {
      setResults(await api<CatalogEntry[]>(`/connectors/catalog?q=${encodeURIComponent(term.trim())}`));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="Add from the catalog" sub="Hundreds of services publish MCP servers in the official registry. Search it, read what a server does, then add it.">
      <div className="flex items-end gap-3">
        <label className="flex h-11 flex-1 items-center gap-2.5 border-b border-line-2 text-muted transition-colors focus-within:border-ink">
          <Glyph name="search" size={16} />
          <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void search()} placeholder="Search: notion, postgres, weather…" aria-label="Search the registry" className="min-w-0 flex-1 bg-transparent text-[16px] text-ink placeholder:text-faint focus:outline-none" />
        </label>
        <Button disabled={busy || q.trim().length < 2} onClick={() => void search()}>
          {busy ? <Spinner /> : 'Search'}
        </Button>
      </div>
      <div className="mt-4 flex flex-wrap gap-1.5">
        {suggested.map((s) => (
          <Chip key={s} onClick={() => void search(s)}>
            {s}
          </Chip>
        ))}
      </div>
      {results && (
        <div className="mt-6">
          {results.length ? (
            <div className={rowsCls}>
              {results.map((r) => (
                <div key={`${r.name}@${r.version}`} className="flex items-start gap-4 py-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2.5 text-[15px] font-medium">
                      {r.title || r.connector.name}
                      <span className="font-mono text-[11px] font-normal text-faint">
                        {r.name} {r.version}
                      </span>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-muted">{r.description}</p>
                    <p className="mt-0.5 font-mono text-[11px] text-faint">{r.connector.transport === 'stdio' ? `runs on this PC · ${r.connector.command}` : 'on a server'}</p>
                  </div>
                  <Button size="sm" icon="plus" onClick={() => setAdding(r)}>
                    Add
                  </Button>
                </div>
              ))}
            </div>
          ) : (
            <Empty title={`Nothing found for “${q}”`}>
              Try a shorter or different word.
            </Empty>
          )}
        </div>
      )}
      {adding && <AddDialog entry={adding} onClose={() => setAdding(null)} />}
    </Section>
  );
}

export function ConnectorsView() {
  const connectors = useApp((s) => s.connectors);
  const [secrets, setSecrets] = useState<string[]>([]);
  const [suggested, setSuggested] = useState<string[]>([]);
  const loadSecrets = useCallback(async () => {
    try {
      setSecrets((await api<{ set: string[] }>('/secrets')).set);
    } catch (e) {
      fail(e);
    }
  }, []);
  useEffect(() => {
    void loadSecrets();
    void api<{ connectors: Connector[]; suggested: string[] }>('/connectors')
      .then((r) => setSuggested(r.suggested ?? []))
      .catch(() => {});
    void refreshConnectors().catch(fail);
  }, [loadSecrets]);

  const pinned = connectors.filter((c) => c.source === 'pinned');
  const added = connectors.filter((c) => c.source !== 'pinned');

  return (
    <Screen
      title="Connectors"
      meta={`${connectors.filter((c) => c.enabled && c.status === 'ready').length} connected · ${KEYS.filter((k) => secrets.includes(k.name)).length} of ${KEYS.length} keys set`}
      sub="Model keys unlock GPT, Claude and OpenRouter. Connectors give agents tools from other services through MCP."
    >
      <Section
        title="GPT, Claude and more"
        sub="Sign in with OpenRouter, or add a key. Keys are kept in the OS keychain of the PC running openbot, and sent only to their own service."
        actions={
          <Button kind="primary" size="sm" icon="key" onClick={() => setState({ connect: 'pick' })}>
            Connect GPT or Claude
          </Button>
        }
      >
        <div className={rowsCls}>
          {KEYS.map((k) => (
            <KeyRow
              key={k.name}
              k={k}
              set={secrets.includes(k.name)}
              onChanged={() => {
                void loadSecrets();
                setTimeout(() => void refreshModels().catch(() => {}), 500);
              }}
            />
          ))}
        </div>
      </Section>

      {added.length > 0 && (
        <Section title="Added by you">
          <div className={rowsCls}>
            {added.map((c) => (
              <ConnectorRow key={c.id} c={c} />
            ))}
          </div>
        </Section>
      )}

      <Section title="Ready to turn on" sub="Set up and tested with openbot. Some need a key, a sign-in or a program on this PC.">
        {pinned.length ? (
          <div className={rowsCls}>
            {pinned.map((c) => (
              <ConnectorRow key={c.id} c={c} />
            ))}
          </div>
        ) : (
          <div className="flex items-center gap-2 border-y border-line py-6 text-[13.5px] text-muted">
            <Spinner /> Loading the connectors…
          </div>
        )}
      </Section>

      <Catalog suggested={suggested} />
    </Screen>
  );
}
