import { and, eq } from 'drizzle-orm';
import {
  listRepositories,
  renderAccess,
  repositoryToken,
  vercelAccess,
} from '../connections/access';
import { findComponent } from '../db/projects';
import { components, environments } from '../db/schema';
import { Problem } from '../http/problem';
import {
  branchHead,
  compareCommits,
  compareContents,
  listVersionTags,
  readPackage,
  readRepository,
} from '../providers/github';
import { readLatest } from '../providers/npm';
import type { Services } from '../services';
import { findSettings } from '../versions/settings';
import { type EnvironmentKey, findDeployment, recordDeployments } from './deployments';
import { type Observation, observeRender, observeVercel, observeWorkflows } from './observations';

type Component = NonNullable<Awaited<ReturnType<typeof findComponent>>>;
type EnvironmentName = EnvironmentKey['environment'];
type Provider = NonNullable<(typeof environments.$inferSelect)['failingProvider']>;
type Changes = Partial<typeof environments.$inferInsert>;

export async function refreshComponent(services: Services, userId: string, componentId: string) {
  const component = await findComponent(services.database, userId, componentId);
  if (!component) throw new Problem('notFound');
  const own = and(eq(environments.userId, userId), eq(environments.componentId, componentId));
  await services.database.update(environments).set({ attemptedAt: services.now() }).where(own);
  try {
    if (component.target === 'npm') await refreshLibrary(services, component);
    else await asking('github', () => refreshDeployments(services, component));
  } catch (error) {
    if (!(error instanceof CheckFailure)) throw error;
    const { reason: checkFailure, provider: failingProvider } = error;
    await services.database.update(environments).set({ checkFailure, failingProvider }).where(own);
  }
}

class CheckFailure extends Error {
  constructor(
    readonly provider: Provider,
    readonly reason: string,
  ) {
    super(`${provider}: ${reason}`);
  }
}

/** Remembers who failed: checking a library asks npm first and GitHub afterwards. */
async function asking<Answer>(provider: Provider, work: () => Promise<Answer>): Promise<Answer> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof Problem)) throw error;
    throw new CheckFailure(provider, error.details.reason ?? error.code);
  }
}

async function refreshDeployments(services: Services, component: Component) {
  const { userId, id: componentId, repository } = component;
  const token = await repositoryToken(services, userId, repository, {
    contents: 'read',
    actions: 'read',
  });
  const [observations, tags, versioned] = await Promise.all([
    observe(services, component, token),
    listVersionTags(token, repository),
    findSettings(services, userId, componentId),
  ]);
  const versionOf = (commit: string | null) =>
    tags.find((tag) => tag.commit === commit)?.name ?? null;

  let candidate: string | null = null;
  for (const name of ['pre', 'pro'] as const) {
    const environment = component.environments.find((found) => found.name === name);
    if (!environment) continue;
    const key = { userId, componentId, environment: name };
    const observation = observations.get(name) ?? { records: [] };
    await recordDeployments(
      services,
      key,
      observation.records.map((record) => ({
        ...record,
        version: record.version ?? versionOf(record.commit),
      })),
    );
    const { currentId } = observation;
    const current = currentId === null ? undefined : await findDeployment(services, key, currentId);
    const deployed = current?.commit ?? null;
    const available: string | null =
      candidate ??
      (environment.branch ? await branchHead(token, repository, environment.branch) : deployed);
    const newest =
      (name === 'pro' && versioned && (await branchHead(token, repository, versioned.source))) ||
      available;
    const comparison =
      deployed && newest ? await compareContents(token, repository, deployed, newest) : null;
    await save(services, key, {
      deployedId: current?.externalId ?? currentId ?? null,
      deployedCommit: deployed,
      deployedVersion: current?.version ?? versionOf(deployed),
      deployedAt: current?.createdAt ?? null,
      availableCommit: available,
      availableVersion: versionOf(available),
      comparison: comparison?.status ?? null,
      pendingCommits: comparison?.aheadBy ?? null,
      lastStatus: lastStatus(observation),
      ...(observation.url && { url: observation.url }),
    });
    candidate = deployed;
  }
}

async function observe(
  services: Services,
  { target, userId, externalId, repository, environments }: Component,
  token: string,
): Promise<Map<EnvironmentName, Observation>> {
  if (target === 'vercel') {
    return asking('vercel', async () =>
      observeVercel(await vercelAccess(services, userId), externalId ?? '', environments),
    );
  }
  if (target === 'render') {
    return asking('render', async () => {
      const access = await renderAccess(services, userId);
      return new Map([['pro', await observeRender(access.token, externalId ?? '')]]);
    });
  }
  return observeWorkflows(token, repository, environments);
}

async function refreshLibrary(services: Services, component: Component) {
  const published = await asking('npm', () =>
    readLatest(component.externalId ?? '').catch((error) => {
      if (isNewPackage(component, error)) return null;
      throw error;
    }),
  );
  await asking('github', () =>
    published
      ? compareLibrary(services, component, published)
      : observeNewPackage(services, component),
  );
}

/** Without a known repository, or once it has been out, a missing package is a problem. */
const isNewPackage = ({ repository, environments }: Component, error: unknown) =>
  error instanceof Problem &&
  error.code === 'notFound' &&
  repository !== '' &&
  environments.every(({ deployedVersion }) => deployedVersion === null);

async function observeNewPackage(
  services: Services,
  { userId, id: componentId, repository, externalId }: Component,
) {
  const token = await repositoryToken(services, userId, repository, { contents: 'read' });
  const { defaultBranch } = await readRepository(token, repository);
  const [head, file] = await Promise.all([
    branchHead(token, repository, defaultBranch),
    readPackage(token, repository, '', defaultBranch),
  ]);
  if (file?.name !== externalId) throw new Problem('providerRejected', { reason: 'missing' });
  await save(
    services,
    { userId, componentId, environment: 'pro' },
    { availableCommit: head, availableVersion: file?.version ?? null },
  );
}

async function compareLibrary(
  services: Services,
  component: Component,
  published: Awaited<ReturnType<typeof readLatest>>,
) {
  const { userId, id: componentId } = component;
  const remember = (repository: string) =>
    services.database
      .update(components)
      .set({ repository })
      .where(and(eq(components.userId, userId), eq(components.id, componentId)));
  const declared = published.repository ?? component.repository;
  if (!declared) throw new Problem('providerRejected', { reason: 'repository' });
  if (!component.repository) await remember(declared);
  const { token, repository, defaultBranch } = await openRepository(
    services,
    component,
    published,
    declared,
  );
  if (repository !== (component.repository ?? declared)) await remember(repository);
  const [head, file, tags] = await Promise.all([
    branchHead(token, repository, defaultBranch),
    readPackage(token, repository, published.directory, defaultBranch),
    published.commit ? [] : listVersionTags(token, repository),
  ]);
  const commit =
    published.commit ??
    tags.find(({ name }) => name.replace(/^v/, '') === published.version)?.commit ??
    null;
  const comparison = commit && head ? await compareCommits(token, repository, commit, head) : null;
  await save(
    services,
    { userId, componentId, environment: 'pro' },
    {
      deployedCommit: commit,
      deployedVersion: published.version,
      availableCommit: head,
      availableVersion: file?.version ?? null,
      comparison: comparison?.status ?? null,
      pendingCommits: comparison?.aheadBy ?? null,
    },
  );
}

/** What npm says can be out of date, so a repository with almost the same name also counts. */
async function openRepository(
  services: Services,
  { userId, externalId, repository: known }: Component,
  { directory }: Awaited<ReturnType<typeof readLatest>>,
  declared: string,
) {
  const open = async (repository: string) => {
    const token = await repositoryToken(services, userId, repository, { contents: 'read' });
    const { defaultBranch } = await readRepository(token, repository);
    return { token, repository, defaultBranch };
  };
  try {
    return await open(known && isNamesake(known, declared) ? known : declared);
  } catch (error) {
    const { reason } = error instanceof Problem ? error.details : {};
    if (reason !== 'permissions' && reason !== 'missing') throw error;
    const repositories = await listRepositories(services, userId);
    for (const { name } of repositories.filter(({ name }) => isNamesake(name, declared))) {
      const found = await open(name);
      const file = await readPackage(found.token, name, directory, found.defaultBranch);
      if (file?.name === externalId) return found;
    }
    throw error;
  }
}

const isNamesake = (one: string, other: string) => plainName(one) === plainName(other);
const plainName = (repository: string) => {
  const [owner = '', name = ''] = repository.toLowerCase().split('/');
  return `${owner}/${name.replace(/[-_.]/g, '')}`;
};

async function save(
  { database, now }: Services,
  { userId, componentId, environment }: EnvironmentKey,
  changes: Changes,
) {
  await database
    .update(environments)
    .set({ ...changes, checkedAt: now(), checkFailure: null, failingProvider: null })
    .where(
      and(
        eq(environments.userId, userId),
        eq(environments.componentId, componentId),
        eq(environments.name, environment),
      ),
    );
}

function lastStatus({ records }: Observation) {
  const [last] = records
    .filter(({ status }) => status !== 'cancelled')
    .toSorted((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return last?.status ?? null;
}
