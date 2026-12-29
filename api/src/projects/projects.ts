import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { renderAccess, repositoryName, repositoryToken, vercelAccess } from '../connections/access';
import { connectScope, findPackageOwners } from '../connections/npm-accounts';
import {
  type ComponentTree,
  findComponent,
  findProject,
  lastActivity,
  listComponents,
  listDeployments,
  listLastPublications,
  listProjects,
} from '../db/projects';
import {
  autoDeployPauses,
  components,
  environmentNames,
  environments,
  projects,
  workflowRefs,
} from '../db/schema';
import { componentState, environmentState } from '../domain/pending';
import { Problem } from '../http/problem';
import { resumeAutoDeploy } from '../operations/auto-deploy';
import { listCommits, listRecentCommits, readPackage, readRepository } from '../providers/github';
import { readService } from '../providers/render';
import { readProject } from '../providers/vercel';
import { randomToken } from '../security/random';
import type { Services } from '../services';
import { findTemplate } from '../templates';
import { address } from '../templates/settings';
import { findSettings } from '../versions/settings';

const LIBRARIES_PER_REQUEST = 25;
const COMPONENTS_PER_INSERT = 10;
const RECENT_DEPLOYMENTS = 5;

export const projectName = z.string().trim().min(1).max(60);
const branch = z.string().trim().min(1).max(250);
const workflow = z.string().regex(/^[\w.-]{1,100}\.ya?ml$/);
const workflowInput = z.string().regex(/^[A-Za-z_][\w-]{0,99}$/);
const externalId = z.string().regex(/^[\w-]{1,100}$/);

const environmentList = <Item extends z.ZodType<{ name: 'pre' | 'pro' }>>(item: Item) =>
  z
    .array(item)
    .min(1)
    .max(environmentNames.length)
    .refine((list) => new Set(list.map(({ name }) => name)).size === list.length);

const workflows = environmentList(
  z
    .object({
      name: z.enum(environmentNames),
      branch,
      workflow,
      workflowInput: workflowInput.optional(),
      workflowAccepts: z.enum(workflowRefs).optional(),
      url: address.optional(),
      requiresApproval: z.boolean().optional(),
    })
    .refine(
      ({ workflowInput, workflowAccepts }) => Boolean(workflowInput) === Boolean(workflowAccepts),
    ),
);

export const newComponent = z.discriminatedUnion('target', [
  z.object({
    target: z.enum(['server', 'mobile']),
    name: projectName.optional(),
    repository: repositoryName,
    environments: workflows,
    templateSettings: z.record(z.string(), z.unknown()).optional(),
  }),
  z.object({
    target: z.literal('vercel'),
    name: projectName.optional(),
    externalId,
    environments: environmentList(
      z.object({ name: z.enum(environmentNames), branch: branch.nullable() }),
    ),
  }),
  z.object({ target: z.literal('render'), name: projectName.optional(), externalId }),
  z
    .object({
      target: z.literal('npm'),
      packages: z.array(z.string().max(214)).min(1).max(LIBRARIES_PER_REQUEST),
      repository: repositoryName.optional(),
    })
    .refine(({ packages, repository }) => !repository || packages.length === 1),
]);

export const projectChanges = z.object({ name: projectName });
export const projectSettings = projectChanges.extend({ telegramAlerts: z.boolean().optional() });
export const componentChanges = z.object({
  name: projectName,
  environments: environmentList(
    z
      .object({
        name: z.enum(environmentNames),
        branch: branch.nullable(),
        workflow: workflow.optional(),
        workflowInput: workflowInput.optional(),
        workflowAccepts: z.enum(workflowRefs).optional(),
      })
      .refine(
        ({ workflow, workflowInput, workflowAccepts }) =>
          Boolean(workflow) === Boolean(workflowInput) &&
          Boolean(workflowInput) === Boolean(workflowAccepts),
      ),
  ).optional(),
});

type NewComponent = z.infer<typeof newComponent>;
type ComponentValues = Pick<
  typeof components.$inferInsert,
  'name' | 'repository' | 'target' | 'connectionId' | 'externalId' | 'templateSettings'
> & {
  environments: Pick<
    typeof environments.$inferInsert,
    | 'name'
    | 'branch'
    | 'workflow'
    | 'workflowInput'
    | 'workflowAccepts'
    | 'url'
    | 'requiresApproval'
  >[];
};

export async function summarizeProjects({ database }: Services, userId: string) {
  const [found, all, activity] = await Promise.all([
    listProjects(database, userId),
    listComponents(database, userId),
    lastActivity(database, userId),
  ]);
  return found.map(({ id, name }) => {
    const own = all.filter(({ projectId }) => projectId === id);
    const dates = own.flatMap((component) => activity.get(component.id)?.getTime() ?? []);
    return {
      id,
      name,
      lastActivityAt: dates.length > 0 ? new Date(Math.max(...dates)) : null,
      components: own.map((component) => {
        const failed = component.environments.find(({ checkFailure }) => checkFailure);
        return {
          id: component.id,
          name: component.name,
          target: component.target,
          state: stateOf(component),
          approval: component.approval,
          checkFailure: failed?.checkFailure ?? null,
          failingProvider: failed?.failingProvider ?? null,
        };
      }),
    };
  });
}

export async function describeProject({ database }: Services, userId: string, projectId: string) {
  const project = await findProject(database, userId, projectId);
  if (!project) throw new Problem('notFound');
  return {
    id: project.id,
    name: project.name,
    telegramAlerts: project.telegramAlerts,
    components: project.components.map(publicComponent),
  };
}

export async function describeComponent(services: Services, userId: string, id: string) {
  const { database } = services;
  const component = await findComponent(database, userId, id);
  if (!component) throw new Problem('notFound');
  const [[project], recent, versioned] = await Promise.all([
    database
      .select({ id: projects.id, name: projects.name })
      .from(projects)
      .where(and(eq(projects.userId, userId), eq(projects.id, component.projectId))),
    listDeployments(database, component, RECENT_DEPLOYMENTS),
    findSettings(services, userId, id),
  ]);
  return {
    ...publicComponent(component),
    project,
    versionSource: versioned?.source ?? null,
    deployments: recent.map(({ userId: _, componentId: __, externalId, ...deployment }) => ({
      ...deployment,
      id: externalId,
      active: component.environments.some(
        ({ name, deployedId }) => name === deployment.environment && deployedId === externalId,
      ),
    })),
  };
}

export async function listLibraries({ database }: Services, userId: string) {
  const [found, publications] = await Promise.all([
    listComponents(database, userId, 'npm'),
    listLastPublications(database, userId),
  ]);
  return found.map((library) => ({
    ...publicComponent(library),
    publication: publications.get(library.id) ?? null,
  }));
}

export async function createProject(services: Services, userId: string, name: string) {
  const { database, now } = services;
  const existing = await listProjects(database, userId);
  if (existing.some((project) => sameName(project.name, name))) throw new Problem('nameTaken');
  const id = randomToken();
  await database.insert(projects).values({ userId, id, name, createdAt: now() });
  return { id, name };
}

export async function changeProject(
  { database }: Services,
  userId: string,
  id: string,
  { name, telegramAlerts }: z.infer<typeof projectSettings>,
) {
  const all = await listProjects(database, userId);
  const current = all.find((project) => project.id === id);
  if (!current) throw new Problem('notFound');
  if (all.some((project) => project.id !== id && sameName(project.name, name))) {
    throw new Problem('nameTaken');
  }
  await database
    .update(projects)
    .set({ name, telegramAlerts })
    .where(and(eq(projects.userId, userId), eq(projects.id, id)));
  return { previousName: current.name };
}

export async function removeProject(services: Services, userId: string, id: string) {
  const project = await findProject(services.database, userId, id);
  if (!project) throw new Problem('notFound');
  await resumeAutoDeploys(services, userId, project.components);
  await services.database
    .delete(projects)
    .where(and(eq(projects.userId, userId), eq(projects.id, id)));
  return { name: project.name };
}

export async function changeComponent(
  { database }: Services,
  userId: string,
  id: string,
  changes: z.infer<typeof componentChanges>,
) {
  const component = await findComponent(database, userId, id);
  if (!component) throw new Problem('notFound');
  const siblings = await findProject(database, userId, component.projectId);
  const taken = siblings?.components.some(
    (other) => other.id !== id && sameName(other.name, changes.name),
  );
  if (taken) throw new Problem('nameTaken');
  const changed = (changes.environments ?? []).filter(({ name, branch, workflow }) => {
    const current = component.environments.find((environment) => environment.name === name);
    if (!current) throw new Problem('invalidRequest');
    const moves = current.branch !== branch;
    if (moves && !canChooseBranch(component.target, name, branch)) {
      throw new Problem('invalidRequest');
    }
    if (workflow && !canChooseWorkflow(component)) throw new Problem('invalidRequest');
    return moves || Boolean(workflow);
  });

  await database
    .update(components)
    .set({ name: changes.name })
    .where(and(eq(components.userId, userId), eq(components.id, id)));
  for (const { name, ...values } of changed) {
    await database
      .update(environments)
      .set({ ...values, availableCommit: null, availableVersion: null, comparison: null })
      .where(
        and(
          eq(environments.userId, userId),
          eq(environments.componentId, id),
          eq(environments.name, name),
        ),
      );
  }
  return { deploysChanged: changed.length > 0, previousName: component.name };
}

export async function removeComponent(services: Services, userId: string, id: string) {
  const component = await findComponent(services.database, userId, id);
  if (!component) throw new Problem('notFound');
  await resumeAutoDeploys(services, userId, [component]);
  await services.database
    .delete(components)
    .where(and(eq(components.userId, userId), eq(components.id, id)));
  return { name: component.name };
}

export async function addComponents(
  services: Services,
  userId: string,
  projectId: string,
  request: NewComponent,
) {
  const { database, now } = services;
  const project = await findProject(database, userId, projectId);
  if (!project) throw new Problem('notFound');

  const values =
    request.target === 'npm'
      ? newLibraries(project.components, await describeLibraries(services, userId, request))
      : [await describeNew(services, userId, request)];
  const taken = ({ name }: ComponentValues) =>
    project.components.some((component) => sameName(component.name, name));
  if (values.some(taken)) throw new Problem('nameTaken');

  const added = values.map(({ environments, ...component }) => ({
    component: { ...component, userId, projectId, id: randomToken(), createdAt: now() },
    environments,
  }));
  for (let start = 0; start < added.length; start += COMPONENTS_PER_INSERT) {
    const chunk = added.slice(start, start + COMPONENTS_PER_INSERT);
    await database.insert(components).values(chunk.map(({ component }) => component));
    await database.insert(environments).values(
      chunk.flatMap(({ component, environments }) =>
        environments.map((environment) => ({
          ...environment,
          userId,
          componentId: component.id,
        })),
      ),
    );
  }
  return {
    project: project.name,
    added: added.map(({ component: { id, name } }) => ({ id, name })),
  };
}

export async function listPendingCommits(services: Services, userId: string, id: string) {
  const component = await findComponent(services.database, userId, id);
  if (!component) throw new Problem('notFound');
  const production = component.environments.find(({ name }) => name === 'pro');
  const { deployedCommit, availableCommit, comparison } = production ?? {};
  const newest = (await findSettings(services, userId, id))?.source ?? availableCommit;
  const isNew = component.target === 'npm' && production?.deployedVersion === null;
  if (!newest || (!deployedCommit && !isNew) || deployedCommit === newest) return [];
  if (comparison === 'identical' || comparison === 'behind') return [];
  const token = await repositoryToken(services, userId, component.repository, {
    contents: 'read',
  });
  return deployedCommit
    ? listCommits(token, component.repository, deployedCommit, newest)
    : listRecentCommits(token, component.repository, newest);
}

async function describeNew(
  services: Services,
  userId: string,
  request: Exclude<NewComponent, { target: 'npm' }>,
): Promise<ComponentValues> {
  if (request.target === 'vercel') {
    const { token, teamId } = await vercelAccess(services, userId);
    const found = await readProject(token, teamId, request.externalId);
    const { name, repository } = await requireRepository(services, userId, found.repository);
    return {
      name: request.name ?? name,
      repository,
      target: 'vercel',
      connectionId: 'vercel',
      externalId: found.id,
      environments: request.environments.map((environment) => ({
        name: environment.name,
        branch:
          environment.name === 'pro'
            ? (found.productionBranch ?? environment.branch)
            : environment.branch,
      })),
    };
  }
  if (request.target === 'render') {
    const { token } = await renderAccess(services, userId);
    const found = await readService(token, request.externalId);
    const { name, repository } = await requireRepository(services, userId, found.repository);
    return {
      name: request.name ?? name,
      repository,
      target: 'render',
      connectionId: 'render',
      externalId: found.id,
      environments: [{ name: 'pro', branch: found.branch, url: found.url }],
    };
  }
  const { templateSettings = null } = request;
  if (templateSettings && !findTemplate(request.target)?.accepts(templateSettings)) {
    throw new Problem('invalidRequest');
  }
  const { name, repository } = await requireRepository(services, userId, request.repository);
  return {
    name: request.name ?? name,
    repository,
    target: request.target,
    connectionId: 'github',
    environments: request.environments,
    templateSettings,
  };
}

async function requireRepository(services: Services, userId: string, repository: string | null) {
  if (!repository) throw new Problem('providerRejected', { reason: 'repository' });
  const token = await repositoryToken(services, userId, repository, { metadata: 'read' });
  const found = await readRepository(token, repository);
  return { repository: found.name, name: found.name.split('/')[1] ?? found.name };
}

/** Two accounts can have a library with the same short name: the second one keeps its scope. */
function newLibraries(present: ComponentTree[], libraries: ComponentValues[]) {
  const names = present.map(({ name }) => name);
  const taken = (name: string) => names.some((other) => sameName(other, name));
  return libraries.flatMap((library) => {
    const isPresent = present.some(
      ({ target, externalId }) => target === 'npm' && externalId === library.externalId,
    );
    const name = [library.name, library.externalId ?? ''].find((name) => !taken(name));
    if (isPresent || !name) return [];
    names.push(name);
    return [{ ...library, name }];
  });
}

async function describeLibraries(
  services: Services,
  userId: string,
  { packages, repository }: Extract<NewComponent, { target: 'npm' }>,
): Promise<ComponentValues[]> {
  if (repository) {
    const token = await repositoryToken(services, userId, repository, { contents: 'read' });
    const { defaultBranch } = await readRepository(token, repository);
    const file = await readPackage(token, repository, '', defaultBranch);
    if (!file?.name || file.name !== packages[0]) throw new Problem('invalidRequest');
    await connectScope(services, userId, file.name);
  }
  const chosen = await findPackageOwners(services, userId, [...new Set(packages)]);
  return chosen.map(({ name, owner }) => ({
    name: name.replace(`@${owner.name}/`, ''),
    repository: repository ?? '',
    target: 'npm' as const,
    connectionId: owner.id,
    externalId: name,
    environments: [{ name: 'pro' as const }],
  }));
}

function canChooseBranch(
  target: ComponentTree['target'],
  name: 'pre' | 'pro',
  branch: string | null,
) {
  if (target === 'vercel') return name === 'pre';
  return (target === 'server' || target === 'mobile') && branch !== null;
}

const canChooseWorkflow = ({ target, templateSettings }: ComponentTree) =>
  (target === 'server' || target === 'mobile') && templateSettings === null;

// Nobody else would resume what Nexus paused, so only a provider that no longer gives access lets it go.
async function resumeAutoDeploys(services: Services, userId: string, removed: ComponentTree[]) {
  const paused = await services.database
    .select({ id: autoDeployPauses.componentId })
    .from(autoDeployPauses)
    .where(eq(autoDeployPauses.userId, userId));
  const affected = removed.filter((component) => paused.some(({ id }) => id === component.id));
  await Promise.all(
    affected.map((component) =>
      resumeAutoDeploy({ services, component }).catch((error) => {
        const { reason } = error instanceof Problem ? error.details : { reason: 'unreachable' };
        if (reason === 'unreachable' || reason === 'quota') throw error;
      }),
    ),
  );
}

const stateOf = ({ target, environments, approval }: ComponentTree) =>
  approval ? ({ kind: 'awaitingApproval' } as const) : componentState(target, environments);

const publicComponent = ({ environments, approval, ...component }: ComponentTree) => ({
  id: component.id,
  projectId: component.projectId,
  name: component.name,
  target: component.target,
  repository: component.repository,
  usesTemplate: component.templateSettings !== null,
  ...(component.target === 'npm' && { package: component.externalId }),
  state: stateOf({ ...component, environments, approval }),
  approval,
  environments: environments.map((environment) => ({
    name: environment.name,
    branch: environment.branch,
    workflow: environment.workflow,
    url: environment.url,
    requiresApproval: environment.requiresApproval,
    deployed:
      environment.deployedCommit || environment.deployedVersion
        ? {
            version: environment.deployedVersion,
            number: environment.deployedNumber,
            commit: environment.deployedCommit,
            title: environment.deployedTitle,
            at: environment.deployedAt,
          }
        : null,
    available: { version: environment.availableVersion, commit: environment.availableCommit },
    state: environmentState(environment),
    lastStatus: environment.lastStatus,
    checkedAt: environment.checkedAt,
    checkFailure: environment.checkFailure,
    failingProvider: environment.failingProvider,
  })),
});

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
