import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { verifyPasskeySignature } from '../auth/passkeys';
import { getComponentTree } from '../db/projects';
import { configurationDrafts, type environmentNames } from '../db/schema';
import {
  applyChanges,
  type Change,
  type Changes,
  CONFIG,
  type Contents,
  changesBetween,
  digest,
  digestFiles,
  findTarget,
  hiddenSecrets,
  type Manifest,
  missingVariables,
  readContents,
  readManifest,
  sameFiles,
  type Target,
  variableName,
  writeContents,
} from '../domain/configuration';
import { Problem } from '../http/problem';
import { passkeyAnswer } from '../http/request';
import { findServer } from '../links/servers';
import { readEnvironment, readHistory } from '../providers/github-configuration';
import { commitFiles } from '../providers/github-setup';
import { updateRefs } from '../providers/github-versions';
import { decodeBase64Url, encodeBase64 } from '../security/encoding';
import type { Services } from '../services';
import {
  configurationRepository,
  findVault,
  isSame,
  isTrusted,
  openRepository,
} from './repository';

const MAX_VERSIONS = 20;
const MAX_CHANGES = 200;

export type Place = {
  userId: string;
  componentId: string;
  environment: (typeof environmentNames)[number];
};

const value = z
  .string()
  .max(32_000)
  .regex(/^[^\r\n\0]*$/);
export const encrypted = z
  .string()
  .max(100_000)
  .regex(
    /^-----BEGIN AGE ENCRYPTED FILE-----\n[A-Za-z0-9+/=\n]+\n-----END AGE ENCRYPTED FILE-----\n$/,
  );
const change = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('value'), value }),
  z.object({ kind: z.literal('secret'), value: encrypted, hidden: z.boolean() }),
  z.object({ kind: z.literal('removed') }),
]);
export const newChanges = z.object({
  changes: z
    .record(variableName, change)
    .refine((changes) => Object.keys(changes).length <= MAX_CHANGES),
});
export const discarded = z.object({ names: z.array(variableName).max(MAX_CHANGES).optional() });
export const publication = z.object({
  base: z.string().nullable(),
  manifest: z.string().max(200_000),
  answer: passkeyAnswer,
});
export const pastVersion = z.string().regex(/^[0-9a-f]{40}$/);

type Draft = { changes: Changes; updatedAt: Date | null };
type State = {
  name: string;
  repository: string;
  token: string;
  branch: string;
  commit: string;
  target: Target;
  /** PRE, for PRO to be compared with. */
  reference: Contents | null;
  current: Contents;
  manifest: Manifest | null;
  manifestText: string | null;
  draft: Draft;
};

export async function describeConfiguration(services: Services, place: Place) {
  const state = await readCurrent(services, place);
  const { target, reference, current, manifest, manifestText, draft } = state;
  const next = applyChanges(current, draft.changes);
  const hidden = hiddenSecrets(next, { manifest, changes: draft.changes });
  const files = await digestFiles(writeContents(current));
  const missing = missingVariables(reference, next);
  return {
    repository: state.repository,
    path: target.path,
    recipients: target.recipients,
    server: await findServer(services, place, target.recipients.server),
    published: manifest && {
      version: manifest.version,
      createdAt: manifest.createdAt,
      fingerprint: await digest(manifestText ?? ''),
    },
    /** Someone changed the repository without signing it, so the server would not take it. */
    unsigned: !sameFiles(files, manifest?.files ?? {}),
    files,
    variables: names(current, next, missing).map((name) => ({
      name,
      ...describe(name, next, hidden),
      ...(missing.includes(name) && {
        expected: reference?.secrets.has(name) ? 'secret' : 'value',
      }),
      change: draft.changes[name] ? changeOf(name, current, next) : null,
      ...(draft.changes[name] && { previous: current.values.get(name) ?? null }),
    })),
    missing,
  };
}

function names(current: Contents, next: Contents, missing: string[]) {
  const found = [current.values, current.secrets, next.values, next.secrets];
  return [...new Set([...found.flatMap((known) => [...known.keys()]), ...missing])].sort();
}

function describe(name: string, { values, secrets }: Contents, hidden: string[]) {
  if (secrets.has(name)) return { kind: 'secret', hidden: hidden.includes(name) } as const;
  if (values.has(name)) return { kind: 'value', value: values.get(name) ?? '' } as const;
  return { kind: 'none' } as const;
}

const has = ({ values, secrets }: Contents, name: string) => values.has(name) || secrets.has(name);

function changeOf(name: string, current: Contents, next: Contents) {
  if (!has(next, name)) return 'removed';
  return has(current, name) ? 'changed' : 'added';
}

/** Encrypted: only a passkey of the person can open them. */
export async function readSecrets(services: Services, place: Place) {
  const { current, draft } = await readCurrent(services, place);
  return Object.fromEntries(applyChanges(current, draft.changes).secrets);
}

export async function saveChanges(services: Services, place: Place, changes: Changes) {
  const { target, current, draft } = await readCurrent(services, place);
  const savesSecrets = Object.values(changes).some(({ kind }) => kind === 'secret');
  if (savesSecrets && !target.recipients.recovery) {
    throw new Problem('repositoryNotReady', { reason: 'recovery' });
  }
  const merged = Object.entries({ ...draft.changes, ...changes });
  await storeDraft(
    services,
    place,
    merged.filter(([name, change]) => alters(current, name, change)),
  );
}

function alters({ values, secrets }: Contents, name: string, change: Change) {
  if (change.kind === 'removed') return values.has(name) || secrets.has(name);
  return (change.kind === 'value' ? values : secrets).get(name) !== change.value;
}

export async function discardChanges(services: Services, place: Place, names?: string[]) {
  const draft = await readDraft(services, place);
  const kept = names ? Object.entries(draft.changes).filter(([name]) => !names.includes(name)) : [];
  await storeDraft(services, place, kept);
}

export async function publishConfiguration(
  services: Services,
  place: Place,
  author: string,
  { base, manifest: text, answer }: z.infer<typeof publication>,
) {
  const state = await readCurrent(services, place);
  const { token, repository, branch, commit, target, current, draft } = state;
  const published = state.manifestText === null ? null : await digest(state.manifestText);
  if (base !== published) throw new Problem('repositoryChanged');

  const before = writeContents(current);
  if (!sameFiles(await digestFiles(before), state.manifest?.files ?? {})) {
    throw new Problem('checksFailed', { reason: 'unsigned' });
  }
  const next = applyChanges(current, draft.changes);
  const files = writeContents(next);
  const signed = readManifest(text);
  if (signed?.path !== target.path || signed.version !== (state.manifest?.version ?? 0) + 1) {
    throw new Problem('invalidRequest');
  }
  const hidden = hiddenSecrets(next, { manifest: state.manifest, changes: draft.changes });
  const expected = await digestFiles(files);
  if (!sameFiles(expected, signed.files) || hidden.join() !== signed.hidden.toSorted().join()) {
    throw new Problem('repositoryChanged');
  }
  await verifyPasskeySignature(services, place.userId, answer, text);

  const removed = [...before.keys()].filter((path) => !files.has(path));
  const created = await commitFiles(
    token,
    repository,
    commit,
    `${target.path}: versión ${signed.version}`,
    [
      ...[...files]
        .filter(([path, content]) => before.get(path) !== content)
        .map(([path, content]) => ({ path: `${target.path}/${path}`, content })),
      ...removed.map((path) => ({ path: `${target.path}/${path}`, content: null })),
      { path: `${target.path}/manifest.json`, content: text },
      { path: `${target.path}/manifest.sig`, content: signatureFile(answer) },
    ],
    { name: author, email: 'nexus@users.noreply.github.com' },
  );
  const moved = await updateRefs(token, repository, [
    { name: `refs/heads/${branch}`, before: commit, after: created },
  ]);
  if (!moved) throw new Problem('repositoryChanged');
  await forgetDraft(services, place, draft);
  return { name: state.name, version: signed.version };
}

/** With a batch, what was signed is a list of versions that includes this one. */
export function signatureFile({ id, response }: z.infer<typeof passkeyAnswer>, batch?: string) {
  const plain = (text: string) => encodeBase64(decodeBase64Url(text));
  const proof = {
    type: 'webauthn',
    signer: id,
    clientData: plain(response.clientDataJSON),
    authenticatorData: plain(response.authenticatorData),
    signature: plain(response.signature),
    ...(batch && { batch }),
  };
  return `${JSON.stringify(proof, null, 2)}\n`;
}

export async function listConfigurationVersions(services: Services, place: Place) {
  const { repository, token, target } = await locate(services, place);
  const history = await readHistory(token, repository, target.path, MAX_VERSIONS + 1);
  const versions = history.flatMap(({ commit, author, config, manifest: text }) => {
    const manifest = readManifest(text);
    return manifest ? [{ commit, author, manifest, values: valuesOf(config) }] : [];
  });
  return versions.slice(0, MAX_VERSIONS).map(({ commit, author, manifest, values }, index) => {
    const previous = versions[index + 1];
    return {
      commit,
      author,
      version: manifest.version,
      createdAt: manifest.createdAt,
      changed: [
        ...different(values, previous?.values ?? new Map()),
        ...different(
          secretDigests(manifest),
          previous ? secretDigests(previous.manifest) : new Map(),
        ),
      ].sort(),
    };
  });
}

const valuesOf = (config: string) => readContents(new Map([[CONFIG, config]])).values;
const secretDigests = ({ files }: Manifest) => readContents(new Map(Object.entries(files))).secrets;

const different = (one: Map<string, string>, other: Map<string, string>) =>
  [...new Set([...one.keys(), ...other.keys()])].filter(
    (name) => one.get(name) !== other.get(name),
  );

/** Leaves the contents of that version ready to be reviewed and published again. */
export async function restoreVersion(services: Services, place: Place, commit: string) {
  const { repository, token, target, name, component, current } = await readCurrent(
    services,
    place,
  );
  const past = await readEnvironment(token, repository, target.path, commit);
  const manifest = readManifest(past.manifest);
  if (!manifest) throw new Problem('notFound');
  const recipients = findTarget(past.registry ?? '', component, place.environment)?.recipients;
  if (!recipients || !sameRecipients(recipients, target.recipients)) {
    throw new Problem('notSupported');
  }
  const changes = changesBetween(current, readContents(past.files), manifest.hidden);
  await storeDraft(services, place, Object.entries(changes));
  return { name, version: manifest.version };
}

const sameRecipients = (one: Target['recipients'], other: Target['recipients']) =>
  (['server', 'personal', 'recovery', 'viewer'] as const).every(
    (role) => one[role] === other[role],
  );

/** The repository of the owner that keeps the configuration, and where the component is in it. */
export async function openComponent(
  services: Services,
  { userId, componentId, environment }: Place,
) {
  const component = await getComponentTree(services.database, userId, componentId);
  const place = component.environments.find(({ name }) => name === environment);
  if (!place) throw new Problem('notFound');
  if (component.target !== 'server') throw new Problem('notSupported');
  const repository = configurationRepository(component.repository);
  return { component, repository, ...(await openRepository(services, userId, repository)) };
}

async function locate(services: Services, place: Place) {
  const { userId, environment } = place;
  const [{ component, repository, token, registry }, vault] = await Promise.all([
    openComponent(services, place),
    findVault(services, userId),
  ]);
  const target = findTarget(registry.text, component, environment);
  if (!target) throw new Problem('repositoryNotReady', { reason: 'environment' });
  if (vault && isSame(vault.repository, repository) && !isTrusted(vault, target.recipients)) {
    throw new Problem('repositoryNotReady', { reason: 'keys' });
  }
  return {
    component,
    reference: environment === 'pro' ? findTarget(registry.text, component, 'pre') : null,
    name: component.name,
    repository,
    token,
    branch: registry.branch,
    commit: registry.commit,
    target,
  };
}

async function readCurrent(services: Services, place: Place) {
  const located = await locate(services, place);
  const { repository, token, target, commit } = located;
  const [{ files, manifest }, reference, draft] = await Promise.all([
    readEnvironment(token, repository, target.path, commit),
    readReference(located),
    readDraft(services, place),
  ]);
  return {
    ...located,
    reference: readManifest(manifest) && reference,
    current: readContents(files),
    manifest: readManifest(manifest),
    manifestText: manifest,
    draft,
  } satisfies State;
}

type Located = Awaited<ReturnType<typeof locate>>;

async function readReference({ reference, token, repository, commit }: Located) {
  if (!reference) return null;
  const { files } = await readEnvironment(token, repository, reference.path, commit);
  return readContents(files);
}

/** Nothing while the server still reads its own file instead of what Nexus publishes. */
export async function missingToDeploy(services: Services, place: Place) {
  if (place.environment !== 'pro') return [];
  try {
    const located = await locate(services, place);
    const { token, repository, target, commit } = located;
    const [{ files, manifest }, reference] = await Promise.all([
      readEnvironment(token, repository, target.path, commit),
      readReference(located),
    ]);
    return readManifest(manifest) ? missingVariables(reference, readContents(files)) : [];
  } catch (error) {
    if (error instanceof Problem && isUnmanaged(error)) return [];
    throw error;
  }
}

const isUnmanaged = ({ code, details }: Problem) =>
  code === 'repositoryNotReady' ||
  (code === 'providerRejected' && details?.reason === 'permissions');

const ofPlace = ({ userId, componentId, environment }: Place) =>
  and(
    eq(configurationDrafts.userId, userId),
    eq(configurationDrafts.componentId, componentId),
    eq(configurationDrafts.environment, environment),
  );

export async function readDraft({ database }: Services, place: Place): Promise<Draft> {
  const [found] = await database.select().from(configurationDrafts).where(ofPlace(place));
  return found ?? { changes: {}, updatedAt: null };
}

async function storeDraft({ database, now }: Services, place: Place, entries: [string, Change][]) {
  if (entries.length === 0) {
    await database.delete(configurationDrafts).where(ofPlace(place));
    return;
  }
  const draft = { changes: Object.fromEntries(entries), updatedAt: now() };
  await database
    .insert(configurationDrafts)
    .values({ ...place, ...draft })
    .onConflictDoUpdate({
      target: [
        configurationDrafts.userId,
        configurationDrafts.componentId,
        configurationDrafts.environment,
      ],
      set: draft,
    });
}

/** What was saved while publishing is still to be published. */
async function forgetDraft({ database }: Services, place: Place, { updatedAt }: Draft) {
  if (!updatedAt) return;
  await database
    .delete(configurationDrafts)
    .where(and(ofPlace(place), eq(configurationDrafts.updatedAt, updatedAt)));
}
