import { z } from 'zod';
import { renderAccess, repositoryName, repositoryToken, vercelAccess } from '../connections/access';
import { getConnection } from '../connections/connections';
import {
  type ComponentTree,
  findComponent,
  findProject,
  lastActivity,
  listComponents,
  listProjects,
} from '../db/projects';
import { components, environmentNames, environments, projects, workflowRefs } from '../db/schema';
import { componentState, environmentState } from '../domain/pending';
import { Problem } from '../http/problem';
import { listCommits, readRepository } from '../providers/github';
import { listPackages, readLatest } from '../providers/npm';
import { readService } from '../providers/render';
import { readProject } from '../providers/vercel';
import { randomToken } from '../security/random';
import type { Services } from '../services';
import { findTemplate } from '../templates';
import { address } from '../templates/settings';

const LIBRARIES_PER_REQUEST = 25;
const COMPONENTS_PER_INSERT = 10;

export const projectName = z.string().trim().min(1).max(60);
const branch = z.string().trim().min(1).max(250);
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
      workflow: z.string().regex(/^[\w.-]{1,100}\.ya?ml$/),
      workflowInput: z
        .string()
        .regex(/^[A-Za-z_][\w-]{0,99}$/)
        .optional(),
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
  z.object({
    target: z.literal('npm'),
    packages: z.array(z.string().max(214)).min(1).max(LIBRARIES_PER_REQUEST),
  }),
]);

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
      components: own.length,
      lastActivityAt: dates.length > 0 ? new Date(Math.max(...dates)) : null,
      states: own.map((component) => componentState(component.target, component.environments)),
    };
  });
}

export async function describeProject({ database }: Services, userId: string, projectId: string) {
  const project = await findProject(database, userId, projectId);
  if (!project) throw new Problem('notFound');
  return {
    id: project.id,
    name: project.name,
    components: project.components.map(publicComponent),
  };
}

export async function describeComponent({ database }: Services, userId: string, id: string) {
  const component = await findComponent(database, userId, id);
  if (!component) throw new Problem('notFound');
  return publicComponent(component);
}

export async function listLibraries({ database }: Services, userId: string) {
  const found = await listComponents(database, userId, 'npm');
  return found.map(publicComponent);
}

export async function createProject(services: Services, userId: string, name: string) {
  const { database, now } = services;
  const existing = await listProjects(database, userId);
  if (existing.some((project) => sameName(project.name, name))) throw new Problem('nameTaken');
  const id = randomToken();
  await database.insert(projects).values({ userId, id, name, createdAt: now() });
  return { id, name };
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
  const taken = (name: string) =>
    project.components.some((component) => sameName(component.name, name));

  const values =
    request.target === 'npm'
      ? (await describeLibraries(services, userId, request.packages)).filter(
          ({ name }) => !taken(name),
        )
      : [await describeNew(services, userId, request)];
  if (request.target !== 'npm' && values.some(({ name }) => taken(name))) {
    throw new Problem('nameTaken');
  }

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
  return added.map(({ component: { id, name } }) => ({ id, name }));
}

export async function listPendingCommits(services: Services, userId: string, id: string) {
  const component = await findComponent(services.database, userId, id);
  if (!component) throw new Problem('notFound');
  const production = component.environments.find(({ name }) => name === 'pro');
  const { deployedCommit, availableCommit } = production ?? {};
  if (!deployedCommit || !availableCommit || deployedCommit === availableCommit) return [];
  const token = await repositoryToken(services, userId, component.repository, {
    contents: 'read',
  });
  return listCommits(token, component.repository, deployedCommit, availableCommit);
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

async function describeLibraries(
  services: Services,
  userId: string,
  packages: string[],
): Promise<ComponentValues[]> {
  const { account } = await getConnection(services, userId, 'npm');
  const available = new Set(await listPackages(account));
  const chosen = [...new Set(packages)];
  if (chosen.some((name) => !available.has(name))) throw new Problem('invalidRequest');
  return Promise.all(
    chosen.map(async (name) => ({
      name: name.replace(`@${account}/`, ''),
      repository: (await readLatest(name)).repository ?? '',
      target: 'npm' as const,
      connectionId: 'npm',
      externalId: name,
      environments: [{ name: 'pro' as const }],
    })),
  );
}

const publicComponent = ({ environments, ...component }: ComponentTree) => ({
  id: component.id,
  projectId: component.projectId,
  name: component.name,
  target: component.target,
  repository: component.repository,
  usesTemplate: component.templateSettings !== null,
  state: componentState(component.target, environments),
  environments: environments.map((environment) => ({
    name: environment.name,
    branch: environment.branch,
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
  })),
});

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
