import { parse, parseDocument } from 'yaml';
import { z } from 'zod';

const SERVICE = /^[a-z0-9][a-z0-9-]*$/;
export const variableName = z.string().regex(/^[A-Z][A-Z0-9_]{0,99}$/);
export const CONFIG = 'config.env';
const recipient = z.string().startsWith('age1');

const registry = z.object({
  version: z.literal(1),
  recipients: z
    .object({
      recovery: recipient.optional(),
      personal: recipient.optional(),
      viewer: recipient.optional(),
    })
    .default({}),
  projects: z.record(
    z.string().regex(SERVICE),
    z.object({
      services: z.record(
        z.string().regex(SERVICE),
        z.object({
          repo: z.string(),
          environments: z.record(z.string(), z.object({ recipient: recipient.optional() })),
        }),
      ),
    }),
  ),
});

const rules = z
  .object({
    secret: z.boolean().default(false),
    optional: z.boolean().default(false),
    file: z.boolean().default(false),
    view: z.literal('never').optional(),
    default: z.unknown().optional(),
  })
  .nullable()
  .transform((found) => ({
    secret: found?.secret ?? false,
    file: found?.file ?? false,
    hidden: found?.view === 'never',
    required: !found?.optional && found?.default === undefined,
  }));
const spec = z.object({
  version: z.literal(1),
  services: z.record(z.string(), z.object({ variables: z.record(variableName, rules) })),
});

const manifest = z.object({
  format: z.literal(1),
  path: z.string(),
  version: z.number().int().positive(),
  createdAt: z.iso.datetime(),
  files: z.record(z.string(), z.string()),
  hidden: z.array(variableName).default([]),
});

export type Recipients = z.infer<typeof registry>['recipients'] & { server?: string | undefined };
export type Target = { path: string; service: string; recipients: Recipients };
export type Rules = z.infer<typeof rules>;
export type Spec = Map<string, Rules>;
export type Manifest = z.infer<typeof manifest>;
export type Files = Map<string, string>;
export type Change =
  | { kind: 'value'; value: string }
  | { kind: 'secret'; value: string; hidden: boolean }
  | { kind: 'removed' };
export type Declared = Record<string, { secret?: true; file?: true; view?: 'never' } | null>;
export type Changes = Record<string, Change>;
export type Contents = { values: Map<string, string>; secrets: Map<string, string> };

/** Null when the registry does not say where the configuration of the component is. */
export function findTarget(
  text: string,
  { repository, name }: { repository: string; name: string },
  environment: string,
): Target | null {
  const found = registry.safeParse(parseYaml(text)).data;
  if (!found) return null;
  const targets = Object.entries(found.projects).flatMap(([project, { services }]) =>
    Object.entries(services).flatMap(([service, { repo, environments }]) => {
      const place = environments[environment];
      if (!place || repo.toLowerCase() !== repository.toLowerCase()) return [];
      const recipients = { ...found.recipients, server: place.recipient };
      return [{ path: `${project}/${service}/${environment}`, service, recipients }];
    }),
  );
  if (targets.length === 1) return targets[0] ?? null;
  return targets.find(({ service }) => service === name.toLowerCase()) ?? null;
}

export type Location = { path: string; server?: string | undefined };

/** Every environment of the registry, although its component is not in Nexus. */
export function readLocations(text: string) {
  const found = registry.safeParse(parseYaml(text)).data;
  if (!found) return null;
  const locations = Object.entries(found.projects).flatMap(([project, { services }]) =>
    Object.entries(services).flatMap(([service, { environments }]) =>
      Object.entries(environments).map(
        ([environment, { recipient: server }]): Location => ({
          path: `${project}/${service}/${environment}`,
          server,
        }),
      ),
    ),
  );
  return { recipients: found.recipients, locations };
}

/** Changes who can open the secrets without touching the rest of the file. */
export function writeRecipients(text: string, keys: { recovery: string; viewer: string | null }) {
  const document = parseDocument(text);
  document.setIn(['recipients', 'recovery'], keys.recovery);
  if (keys.viewer) document.setIn(['recipients', 'viewer'], keys.viewer);
  else document.deleteIn(['recipients', 'viewer']);
  return document.toString();
}

export function readSpec(text: string | null, service: string): Spec | null {
  const variables = text && spec.safeParse(parseYaml(text)).data?.services[service]?.variables;
  return variables ? new Map(Object.entries(variables)) : null;
}

/** Adds the service to a `nexus.yaml` without touching the others. Null when it cannot be read. */
export function declareService(text: string | null, service: string, declared: Declared) {
  const document = parseDocument(text ?? '');
  if (document.errors.length > 0) return null;
  if (!document.has('version')) document.set('version', 1);
  document.setIn(['services', service], document.createNode({ variables: declared }));
  const written = document.toString({ nullStr: '' });
  return readSpec(written, service) ? written : null;
}

export function readManifest(text: string | null): Manifest | null {
  try {
    return manifest.safeParse(JSON.parse(text ?? '')).data ?? null;
  } catch {
    return null;
  }
}

const secretFile = (name: string) => `secrets/${name}.age`;

export function readContents(files: Files): Contents {
  const values = new Map<string, string>();
  for (const line of (files.get(CONFIG) ?? '').split('\n')) {
    const split = line.indexOf('=');
    if (split > 0 && !line.startsWith('#')) {
      values.set(line.slice(0, split), line.slice(split + 1));
    }
  }
  const secrets = new Map(
    [...files].flatMap(([path, content]) => {
      const name = /^secrets\/(.+)\.age$/.exec(path)?.[1];
      return name ? [[name, content] as const] : [];
    }),
  );
  return { values, secrets };
}

export function writeContents({ values, secrets }: Contents): Files {
  const files: Files = new Map();
  const lines = [...values].sort(byName).map(([name, value]) => `${name}=${value}\n`);
  if (lines.length > 0) files.set(CONFIG, lines.join(''));
  for (const [name, content] of [...secrets].sort(byName)) files.set(secretFile(name), content);
  return files;
}

export function applyChanges({ values, secrets }: Contents, changes: Changes): Contents {
  const next = { values: new Map(values), secrets: new Map(secrets) };
  for (const [name, change] of Object.entries(changes)) {
    next.values.delete(name);
    next.secrets.delete(name);
    if (change.kind === 'value') next.values.set(name, change.value);
    if (change.kind === 'secret') next.secrets.set(name, change.value);
  }
  return next;
}

export function hiddenSecrets(
  { secrets }: Contents,
  known: { spec: Spec | null; manifest: Manifest | null; changes: Changes },
) {
  return [...secrets.keys()]
    .filter((name) => {
      const change = known.changes[name];
      if (known.spec?.get(name)?.hidden) return true;
      return change?.kind === 'secret' ? change.hidden : known.manifest?.hidden.includes(name);
    })
    .sort();
}

/** What has to be saved for an environment to end up with other contents. */
export function changesBetween(current: Contents, wanted: Contents, hidden: string[]): Changes {
  const changes: Changes = {};
  const names = new Set([
    ...current.values.keys(),
    ...current.secrets.keys(),
    ...wanted.values.keys(),
    ...wanted.secrets.keys(),
  ]);
  for (const name of names) {
    const value = wanted.values.get(name);
    const secret = wanted.secrets.get(name);
    if (value !== undefined) {
      if (current.values.get(name) !== value) changes[name] = { kind: 'value', value };
    } else if (secret === undefined) {
      changes[name] = { kind: 'removed' };
    } else if (current.secrets.get(name) !== secret) {
      changes[name] = { kind: 'secret', value: secret, hidden: hidden.includes(name) };
    }
  }
  return changes;
}

export const missingVariables = (spec: Spec | null, { values, secrets }: Contents) =>
  [...(spec ?? [])]
    .filter(([name, { required }]) => required && !values.has(name) && !secrets.has(name))
    .map(([name]) => name)
    .sort();

export async function digest(content: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function digestFiles(files: Files): Promise<Record<string, string>> {
  return Object.fromEntries(
    await Promise.all([...files].map(async ([path, content]) => [path, await digest(content)])),
  );
}

export function sameFiles(one: Record<string, string>, other: Record<string, string>) {
  const paths = Object.keys(one);
  return (
    paths.length === Object.keys(other).length && paths.every((path) => one[path] === other[path])
  );
}

const byName = ([one]: [string, string], [other]: [string, string]) => (one < other ? -1 : 1);

function parseYaml(text: string): unknown {
  try {
    return parse(text);
  } catch {
    return undefined;
  }
}
