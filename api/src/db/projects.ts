import { and, asc, desc, eq, type SQL, sql } from 'drizzle-orm';
import { Problem } from '../http/problem';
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

export async function getComponentTree(database: Database, userId: string, componentId: string) {
  const component = await findComponent(database, userId, componentId);
  if (!component) throw new Problem('notFound');
  return component;
}

export async function getProjectTree(database: Database, userId: string, projectId: string) {
  const project = await findProject(database, userId, projectId);
  if (!project) throw new Problem('notFound');
  return project;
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
  const newest = database
    .select({ at: deployments.createdAt })
    .from(deployments)
    .where(
      and(
        eq(deployments.userId, environments.userId),
        eq(deployments.componentId, environments.componentId),
        eq(deployments.environment, environments.name),
      ),
    )
    .orderBy(desc(deployments.createdAt))
    .limit(1);
  const rows = await database
    .select({ componentId: environments.componentId, at: sql<number | null>`${newest}` })
    .from(environments)
    .where(eq(environments.userId, userId));
  const activity = new Map<string, Date>();
  for (const { componentId, at } of rows) {
    const known = activity.get(componentId)?.getTime() ?? 0;
    if (at && at > known) activity.set(componentId, new Date(at));
  }
  return activity;
}

export async function listLastPublications(database: Database, userId: string) {
  const latest = database
    .select({ id: operations.id })
    .from(operations)
    .where(and(eq(operations.userId, components.userId), eq(operations.componentId, components.id)))
    .orderBy(desc(operations.createdAt))
    .limit(1);
  const rows = await database
    .select({
      componentId: operations.componentId,
      id: operations.id,
      version: operations.version,
      status: operations.status,
      stages: operations.stages,
    })
    .from(components)
    .innerJoin(operations, and(eq(operations.userId, components.userId), eq(operations.id, latest)))
    .where(and(eq(components.userId, userId), eq(components.target, 'npm')));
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
