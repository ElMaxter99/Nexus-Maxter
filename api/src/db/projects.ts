import { and, asc, eq, max, type SQL } from 'drizzle-orm';
import type { Database } from './database';
import { components, deployments, environments, projects, type targets } from './schema';

type Component = typeof components.$inferSelect;
type Project = typeof projects.$inferSelect;
type Environment = typeof environments.$inferSelect & {
  deployedNumber: number | null;
  deployedTitle: string | null;
};

export type ComponentTree = Component & { environments: Environment[] };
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

async function readComponents(database: Database, userId: string, condition?: SQL) {
  const rows = await database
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

  const tree = new Map<string, ComponentTree>();
  for (const { component, environment, deployedNumber, deployedTitle } of rows) {
    const entry = tree.get(component.id) ?? { ...component, environments: [] };
    if (environment) entry.environments.push({ ...environment, deployedNumber, deployedTitle });
    tree.set(component.id, entry);
  }
  return [...tree.values()];
}
