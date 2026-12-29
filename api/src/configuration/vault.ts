import { and, eq, isNotNull } from 'drizzle-orm';
import { z } from 'zod';
import { verifyPasskeySignature } from '../auth/passkeys';
import { listComponents } from '../db/projects';
import { configurationDrafts, environmentNames, hideouts, passkeys, vaults } from '../db/schema';
import {
  type Changes,
  digest,
  digestFiles,
  findTarget,
  readContents,
  readLocations,
  readManifest,
  sameFiles,
  variableName,
  writeContents,
  writeRecipients,
} from '../domain/configuration';
import { Problem } from '../http/problem';
import { passkeyAnswer } from '../http/request';
import { readEnvironment } from '../providers/github-configuration';
import { commitFiles } from '../providers/github-setup';
import { updateRefs } from '../providers/github-versions';
import type { Services } from '../services';
import { encrypted, type Place, readDraft, signatureFile } from './configuration';
import { configurationRepository, findVault, openRepository } from './repository';

const REGISTRY = 'registry.yaml';
const recipient = z.string().regex(/^age1[02-9ac-hj-np-z]{58}$/);
const secrets = z.record(variableName, encrypted);
const places = z
  .array(z.enum(hideouts))
  .min(1)
  .refine((found) => new Set(found).size === found.length);

/** The key that opens the secrets, for one passkey only. */
const activation = z.object({ passkeyId: z.string().max(1400), key: encrypted });
export const viewerKey = z.object({ viewer: recipient, key: encrypted });
export const recoveryCheck = z.object({ recovery: recipient });
export const newVault = z.object({
  recovery: recipient,
  viewer: recipient.nullable(),
  places,
  activation: activation.nullable(),
});
export const rotation = z.object({
  commit: z.string(),
  recovery: recipient,
  viewer: recipient.nullable(),
  places: places.optional(),
  activation: activation.nullable(),
  environments: z
    .array(z.object({ path: z.string(), manifest: z.string().max(200_000), secrets }))
    .max(100),
  drafts: z
    .array(
      z.object({
        componentId: z.string(),
        environment: z.enum(environmentNames),
        updatedAt: z.iso.datetime(),
        secrets,
      }),
    )
    .max(100),
  answer: passkeyAnswer,
});

type Rotation = z.infer<typeof rotation>;
type Activation = z.infer<typeof activation> | null;

export async function describeVault(services: Services, userId: string) {
  const [vault, keys] = await Promise.all([
    findVault(services, userId),
    services.database
      .select({ id: passkeys.id, key: passkeys.viewerKey })
      .from(passkeys)
      .where(and(eq(passkeys.userId, userId), isNotNull(passkeys.viewerKey))),
  ]);
  return {
    recovery: vault && {
      recipient: vault.recovery,
      places: vault.places,
      createdAt: vault.createdAt,
      checkedAt: vault.checkedAt,
    },
    viewer: vault?.viewer ?? null,
    keys: Object.fromEntries(keys.map(({ id, key }) => [id, key])),
  };
}

/** The recipient is known when the code was made before, perhaps from another Nexus. */
export async function findRecovery(services: Services, userId: string) {
  const { registry } = await openOwn(services, userId);
  return { recovery: readRegistered(registry.text).recipients.recovery ?? null };
}

export async function createVault(
  services: Services,
  userId: string,
  author: string,
  { recovery, viewer, places, activation }: z.infer<typeof newVault>,
) {
  const { repository, token, registry } = await openOwn(services, userId);
  if (readRegistered(registry.text).recipients.recovery) throw new Problem('alreadyDone');
  if (!viewer !== !activation) throw new Problem('invalidRequest');
  await requirePasskey(services, userId, activation);
  const content = writeRecipients(registry.text, { recovery, viewer });
  const title = 'Añadir el código de recuperación';
  await publish(token, repository, registry, title, author, [{ path: REGISTRY, content }]);
  await saveVault(services, userId, { repository, recovery, viewer, places }, activation);
}

export async function checkRecovery(
  { database, now }: Services,
  userId: string,
  { recovery }: z.infer<typeof recoveryCheck>,
) {
  const checked = await database
    .update(vaults)
    .set({ checkedAt: now() })
    .where(and(eq(vaults.userId, userId), eq(vaults.recovery, recovery)))
    .returning({ userId: vaults.userId });
  if (checked.length === 0) throw new Problem('invalidCode');
}

export async function saveViewerKey(
  services: Services,
  userId: string,
  passkeyId: string,
  { viewer, key }: z.infer<typeof viewerKey>,
) {
  const vault = await findVault(services, userId);
  if (vault?.viewer !== viewer) throw new Problem('repositoryChanged');
  return storeKey(services, userId, { passkeyId, key });
}

/** Everything that has to be encrypted again when the keys change. */
export async function readVaultContents(services: Services, userId: string) {
  const { repository, commit, recipients, environments, drafts } = await readAll(services, userId);
  return {
    repository,
    commit,
    recipients,
    environments: environments.map(({ path, server, manifest, digests, contents }) => ({
      path,
      server,
      version: manifest.version,
      files: digests,
      hidden: manifest.hidden,
      secrets: Object.fromEntries(contents.secrets),
    })),
    drafts,
  };
}

/** Changes the keys and publishes every environment again, all of it or nothing. */
export async function rotateVault(
  services: Services,
  userId: string,
  author: string,
  request: Rotation,
) {
  const current = await readAll(services, userId);
  const { token, repository, registry, environments, drafts } = current;
  if (request.commit !== current.commit) throw new Problem('repositoryChanged');
  const { recovery, viewer, activation } = request;
  const viewerChanges = viewer !== (current.recipients.viewer ?? null);
  if (viewerChanges && !viewer !== !activation) throw new Problem('invalidRequest');
  await requirePasskey(services, userId, activation);
  if (request.environments.length !== environments.length) throw new Problem('repositoryChanged');

  const published = await Promise.all(
    environments.map(async ({ path, manifest, contents }) => {
      const sent = request.environments.find((one) => one.path === path);
      if (!sent || !sameNames(sent.secrets, contents.secrets.keys())) {
        throw new Problem('repositoryChanged');
      }
      const files = writeContents({ ...contents, secrets: new Map(Object.entries(sent.secrets)) });
      const signed = readManifest(sent.manifest);
      if (
        signed?.path !== path ||
        signed.version !== manifest.version + 1 ||
        signed.hidden.toSorted().join() !== manifest.hidden.toSorted().join() ||
        !sameFiles(await digestFiles(files), signed.files)
      ) {
        throw new Problem('invalidRequest');
      }
      return { path, manifest: sent.manifest, secrets: sent.secrets };
    }),
  );
  const pending = drafts.map((draft) => {
    const sent = request.drafts.find(
      (one) => one.componentId === draft.componentId && one.environment === draft.environment,
    );
    if (
      sent?.updatedAt !== draft.updatedAt ||
      !sameNames(sent.secrets, Object.keys(draft.secrets))
    ) {
      throw new Problem('repositoryChanged');
    }
    return sent;
  });

  const manifests = await Promise.all(published.map(({ manifest }) => digest(manifest)));
  const batch = JSON.stringify({ format: 1, recovery, viewer, manifests });
  await verifyPasskeySignature(services, userId, request.answer, batch);
  const signature = signatureFile(request.answer, batch);
  await publish(token, repository, registry, 'Cambiar el código de recuperación', author, [
    { path: REGISTRY, content: writeRecipients(registry.text, { recovery, viewer }) },
    ...published.flatMap(({ path, manifest, secrets }) => [
      ...Object.entries(secrets).map(([name, content]) => ({
        path: `${path}/secrets/${name}.age`,
        content,
      })),
      { path: `${path}/manifest.json`, content: manifest },
      { path: `${path}/manifest.sig`, content: signature },
    ]),
  ]);

  const known = await findVault(services, userId);
  const places = request.places ?? known?.places ?? [];
  await Promise.all(pending.map((draft) => sealDraft(services, userId, draft)));
  if (viewerChanges) {
    await services.database
      .update(passkeys)
      .set({ viewerKey: null })
      .where(eq(passkeys.userId, userId));
  }
  await saveVault(services, userId, { repository, recovery, viewer, places }, activation);
}

async function openOwn(services: Services, userId: string) {
  const [components, vault] = await Promise.all([
    listComponents(services.database, userId, 'server'),
    findVault(services, userId),
  ]);
  const repositories = new Set(
    components.map(({ repository }) => configurationRepository(repository)),
  );
  if (vault) return openedFrom(services, userId, [vault.repository]);
  return openedFrom(services, userId, [...repositories]);
}

async function openedFrom(services: Services, userId: string, repositories: string[]) {
  let failure: unknown = new Problem('repositoryNotReady', { reason: 'registry' });
  for (const repository of repositories) {
    try {
      return { repository, ...(await openRepository(services, userId, repository)) };
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
}

function readRegistered(text: string) {
  const found = readLocations(text);
  if (!found) throw new Problem('repositoryNotReady', { reason: 'registry' });
  return found;
}

async function readAll(services: Services, userId: string) {
  const { repository, token, registry } = await openOwn(services, userId);
  const { commit, text } = registry;
  const { recipients, locations } = readRegistered(text);
  const [found, drafts] = await Promise.all([
    Promise.all(
      locations.map(async ({ path, server }) => {
        const { files, manifest: signed } = await readEnvironment(token, repository, path, commit);
        const manifest = readManifest(signed);
        const digests = await digestFiles(files);
        if (!sameFiles(digests, manifest?.files ?? {})) {
          throw new Problem('checksFailed', { reason: 'unsigned' });
        }
        return manifest ? [{ path, server, manifest, digests, contents: readContents(files) }] : [];
      }),
    ),
    readDrafts(services, userId, repository, text),
  ]);
  return { repository, token, registry, commit, recipients, environments: found.flat(), drafts };
}

async function readDrafts(services: Services, userId: string, repository: string, text: string) {
  const components = await listComponents(services.database, userId, 'server');
  const places = components
    .filter((component) => configurationRepository(component.repository) === repository)
    .flatMap((component) =>
      component.environments.flatMap(({ name: environment }) => {
        const target = findTarget(text, component, environment);
        return target ? [{ componentId: component.id, environment, target }] : [];
      }),
    );
  const drafts = await Promise.all(
    places.map(async ({ componentId, environment, target }) => {
      const { changes, updatedAt } = await readDraft(services, {
        userId,
        componentId,
        environment,
      });
      const secrets = secretsOf(changes);
      if (!updatedAt || Object.keys(secrets).length === 0) return [];
      return [
        {
          componentId,
          environment,
          path: target.path,
          server: target.recipients.server,
          updatedAt: updatedAt.toISOString(),
          secrets,
        },
      ];
    }),
  );
  return drafts.flat();
}

const secretsOf = (changes: Changes) =>
  Object.fromEntries(
    Object.entries(changes).flatMap(([name, change]) =>
      change.kind === 'secret' ? [[name, { value: change.value, hidden: change.hidden }]] : [],
    ),
  );

function sameNames(sent: Record<string, string>, names: Iterable<string>) {
  const known = [...names];
  return Object.keys(sent).length === known.length && known.every((name) => name in sent);
}

async function publish(
  token: string,
  repository: string,
  { branch, commit }: { branch: string; commit: string },
  title: string,
  author: string,
  files: { path: string; content: string }[],
) {
  const created = await commitFiles(token, repository, commit, title, files, {
    name: author,
    email: 'nexus@users.noreply.github.com',
  });
  const moved = await updateRefs(token, repository, [
    { name: `refs/heads/${branch}`, before: commit, after: created },
  ]);
  if (!moved) throw new Problem('repositoryChanged');
}

async function sealDraft(services: Services, userId: string, draft: Rotation['drafts'][number]) {
  const place: Place = { userId, ...draft };
  const { changes, updatedAt } = await readDraft(services, place);
  if (updatedAt?.toISOString() !== draft.updatedAt) return;
  const sealed = Object.entries(changes).map(([name, change]) => [
    name,
    change.kind === 'secret' ? { ...change, value: draft.secrets[name] ?? change.value } : change,
  ]);
  await services.database
    .update(configurationDrafts)
    .set({ changes: Object.fromEntries(sealed) })
    .where(
      and(
        eq(configurationDrafts.userId, userId),
        eq(configurationDrafts.componentId, place.componentId),
        eq(configurationDrafts.environment, place.environment),
      ),
    );
}

async function saveVault(
  services: Services,
  userId: string,
  vault: Pick<typeof vaults.$inferInsert, 'repository' | 'recovery' | 'viewer' | 'places'>,
  activation: Activation,
) {
  const now = services.now();
  const values = { ...vault, createdAt: now, checkedAt: now };
  if (activation) await storeKey(services, userId, activation);
  await services.database
    .insert(vaults)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: vaults.userId, set: values });
}

async function requirePasskey({ database }: Services, userId: string, activation: Activation) {
  if (!activation) return;
  const found = await database
    .select({ id: passkeys.id })
    .from(passkeys)
    .where(and(eq(passkeys.userId, userId), eq(passkeys.id, activation.passkeyId)));
  if (found.length === 0) throw new Problem('notFound');
}

async function storeKey(
  { database }: Services,
  userId: string,
  { passkeyId, key }: NonNullable<Activation>,
) {
  const [saved] = await database
    .update(passkeys)
    .set({ viewerKey: key })
    .where(and(eq(passkeys.userId, userId), eq(passkeys.id, passkeyId)))
    .returning({ name: passkeys.name });
  if (!saved) throw new Problem('notFound');
  return saved;
}
