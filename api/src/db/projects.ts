import { and, asc, desc, eq, max, type SQL } from 'drizzle-orm';
import type { Database } from './database';
import {
  components,
  deployments,
  environments,
  operations,
  projects,
  type targets,
} from './schema';

type Component = typeof components.$inferSelect;
type Project = typeof projects.$inferSelect;
type Environment = typeof environments.$inferSelect & {
  deployedNumber: number | null;
  deployedTitle: string | null;
};

type Approval = Pick<typeof operations.$inferSelect, 'id' | 'version' | 'commit'>;

export type ComponentTree = Component & {
  environments: Environment[];
  approval: Approval | null;
};
export type ProjectTree = Project & { components: ComponentTree[] };

export async function findProject(
  database: Database,
  userId: string,
  projectId: string,
): Promise<ProjectTree | undefined> {
  const [project] = await database
    .select()
    .from(projects)
    .where(and(eq(projects.userId, userId), eq(projects.id, projectId)));
  if (!project) return undefined;
  const found = await readComponents(database, userId, eq(components.projectId, projectId));
  return { ...project, components: found };
}

export async function findComponent(database: Database, userId: string, componentId: string) {
  const [component] = await readComponents(database, userId, eq(components.id, componentId));
  return component;
}

export async function listComponents(
  database: Database,
  userId: string,
  target?: (typeof targets)[number],
) {
  return readComponents(database, userId, target && eq(components.target, target));
}

export async function listProjects(database: Database, userId: string): Promise<Project[]> {
  return database
    .select()
    .from(projects)
    .where(eq(projects.userId, userId))
    .orderBy(asc(projects.name));
}

export async function lastActivity(database: Database, userId: string) {
  const rows = await database
    .select({ componentId: deployments.componentId, at: max(deployments.createdAt) })
    .from(deployments)
    .where(eq(deployments.userId, userId))
    .groupBy(deployments.componentId);
  return new Map(rows.map(({ componentId, at }) => [componentId, at]));
}

export async function listLastPublications(database: Database, userId: string) {
  const latest = database
    .select({ componentId: operations.componentId, at: max(operations.createdAt).as('at') })
    .from(operations)
    .where(eq(operations.userId, userId))
    .groupBy(operations.componentId)
    .as('latest');
  const rows = await database
    .select({
      componentId: operations.componentId,
      id: operations.id,
      version: operations.version,
      status: operations.status,
      stages: operations.stages,
    })
    .from(operations)
    .innerJoin(
      latest,
      and(eq(latest.componentId, operations.componentId), eq(latest.at, operations.createdAt)),
    )
    .innerJoin(
      components,
      and(eq(components.userId, operations.userId), eq(components.id, operations.componentId)),
    )
    .where(and(eq(operations.userId, userId), eq(components.target, 'npm')));
  return new Map(
    rows.map(({ componentId, stages, ...publication }) => [
      componentId,
      { ...publication, stage: stages.find(({ status }) => status === 'running')?.id ?? null },
    ]),
  );
}

export async function listDeployments(
  database: Database,
  { userId, id, environments: [first, ...others] }: ComponentTree,
  limit: number,
) {
  const environment = others.find(({ name }) => name === 'pro') ?? first;
  if (!environment) return [];
  return database
    .select()
    .from(deployments)
    .where(
      and(
        eq(deployments.userId, userId),
        eq(deployments.componentId, id),
        eq(deployments.environment, environment.name),
      ),
    )
    .orderBy(desc(deployments.createdAt))
    .limit(limit);
}

async function readComponents(database: Database, userId: string, condition?: SQL) {
  const waiting = database
    .select({
      componentId: operations.componentId,
      id: operations.id,
      version: operations.version,
      commit: operations.commit,
    })
    .from(operations)
    .where(and(eq(operations.userId, userId), eq(operations.status, 'waiting')))
    .orderBy(asc(operations.createdAt));
  const reading = database
    .select({
      component: components,
      environment: environments,
      deployedNumber: deployments.number,
      deployedTitle: deployments.title,
    })
    .from(components)
    .leftJoin(
      environments,
      and(eq(environments.userId, components.userId), eq(environments.componentId, components.id)),
    )
    .leftJoin(
      deployments,
      and(
        eq(deployments.userId, environments.userId),
        eq(deployments.componentId, environments.componentId),
        eq(deployments.environment, environments.name),
        eq(deployments.externalId, environments.deployedId),
      ),
    )
    .where(and(eq(components.userId, userId), condition))
    .orderBy(asc(components.name), asc(environments.name));

  const [rows, approvals] = await Promise.all([reading, waiting]);
  const pending = new Map(approvals.map(({ componentId, ...approval }) => [componentId, approval]));
  const tree = new Map<string, ComponentTree>();
  for (const { component, environment, deployedNumber, deployedTitle } of rows) {
    const entry = tree.get(component.id) ?? {
      ...component,
      environments: [],
      approval: pending.get(component.id) ?? null,
    };
    if (environment) entry.environments.push({ ...environment, deployedNumber, deployedTitle });
    tree.set(component.id, entry);
  }
  return [...tree.values()];
}
