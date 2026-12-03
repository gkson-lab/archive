// openbot's settings files. The defaults in config/ are compiled into the engine; a file of the same name in the data
// folder's config directory replaces the compiled one, so an update never overwrites what you changed.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import modelsYaml from '../../config/models.yaml' with { type: 'text' };
import rolesYaml from '../../config/roles.yaml' with { type: 'text' };
import personasYaml from '../../config/personas.yaml' with { type: 'text' };
import connectorsYaml from '../../config/connectors.yaml' with { type: 'text' };

const Provider = z.object({
  name: z.string(),
  api: z.enum(['openai-compatible', 'openai', 'anthropic']),
  base_url: z.string().url(),
  local: z.boolean().default(false),
  /** The name of the secret that holds this provider's API key. */
  key: z.string().optional(),
});
export type Provider = z.infer<typeof Provider>;

export const ModelsFile = z.object({
  providers: z.record(z.string(), Provider),
  default: z.string(),
  vision: z.string().optional(),
  embeddings: z.string().optional(),
  service_defaults: z.record(z.string(), z.string()).default({}),
  featured: z.array(z.string()).default([]),
});
export type ModelsFile = z.infer<typeof ModelsFile>;

export const Perm = z.enum(['allow', 'ask', 'deny']);
export const Look = z.object({
  body: z.string().default('#16181d'),
  eyes: z.string().default('#8199ff'),
  accent: z.string().default('#4466ff'),
  finish: z.string().default('gloss'),
  gear: z.string().default('antenna'),
});
export const RoleDef = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/, 'lower-case letters, digits and dashes, starting with a letter'),
  name: z.string().trim().min(1).max(40),
  number: z.number().int().min(0).max(999).optional(),
  job: z.string().max(400).default(''),
  prompt: z.string().max(8000).default(''),
  model: z.string().optional(),
  persona: z.string().default('default'),
  look: Look.default(Look.parse({})),
  permissions: z.record(z.string(), Perm).default({}),
  /** The folders the files and shell tools may touch. Empty: none. */
  folders: z.array(z.string()).default([]),
  max_steps: z.number().int().min(1).max(40).default(10),
});
export type RoleDef = z.infer<typeof RoleDef>;

export const PersonaDef = z.object({
  id: z.string(),
  name: z.string(),
  about: z.string().default(''),
  prompt: z.string().default(''),
  profanity_off: z.string().optional(),
  profanity_on: z.string().optional(),
});
export type PersonaDef = z.infer<typeof PersonaDef>;

export const PinnedConnector = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
  name: z.string(),
  category: z.string().default('other'),
  about: z.string().default(''),
  transport: z.enum(['stdio', 'http']),
  command: z.string().optional(),
  args: z.array(z.string()).default([]),
  env: z.record(z.string(), z.string()).default({}),
  url: z.string().optional(),
  auth: z.enum(['none', 'token', 'oauth']).default('none'),
  token_help: z.string().optional(),
  needs: z.string().optional(),
});
export type PinnedConnector = z.infer<typeof PinnedConnector>;
export const ConnectorsFile = z.object({
  pinned: z.array(PinnedConnector).default([]),
  suggested_searches: z.array(z.string()).default([]),
});

const FILES = {
  models: { text: modelsYaml, schema: ModelsFile },
  roles: { text: rolesYaml, schema: z.object({ roles: z.array(RoleDef) }) },
  personas: { text: personasYaml, schema: z.object({ personas: z.array(PersonaDef) }) },
  connectors: { text: connectorsYaml, schema: ConnectorsFile },
} as const;
type Files = typeof FILES;

export class Config {
  readonly models: ModelsFile;
  readonly roles: RoleDef[];
  readonly personas: PersonaDef[];
  readonly connectors: z.infer<typeof ConnectorsFile>;
  /** Problems with your own copies of the files: openbot fell back to the defaults for those. */
  readonly warnings: string[] = [];

  constructor(readonly dataDir: string | null = null) {
    this.models = this.load('models');
    this.roles = this.load('roles').roles;
    this.personas = this.load('personas').personas;
    this.connectors = this.load('connectors');
  }

  private load<K extends keyof Files>(name: K): z.infer<Files[K]['schema']> {
    const { text, schema } = FILES[name];
    const own = this.dataDir ? join(this.dataDir, 'config', `${name}.yaml`) : null;
    if (own && existsSync(own)) {
      try {
        return schema.parse(parse(readFileSync(own, 'utf8'))) as z.infer<Files[K]['schema']>;
      } catch (e) {
        this.warnings.push(`Your ${name}.yaml could not be read, so the default is used: ${(e as Error).message.slice(0, 300)}`);
      }
    }
    return schema.parse(parse(text)) as z.infer<Files[K]['schema']>;
  }

  provider(name: string): Provider | undefined {
    return this.models.providers[name];
  }
}
