import { and, asc, eq } from 'drizzle-orm';
import type { Database } from './database';
import { components, environments, projects } from './schema';

type Component = typeof components.$inferSelect;
type Environment = typeof environments.$inferSelect;
type Project = typeof projects.$inferSelect;

export type ProjectTree = Project & {
  components: (Component & { environments: Environment[] })[];
};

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

  const rows = await database
    .select({ component: components, environment: environments })
    .from(components)
    .leftJoin(
      environments,
      and(eq(environments.userId, components.userId), eq(environments.componentId, components.id)),
    )
    .where(and(eq(components.userId, userId), eq(components.projectId, projectId)))
    .orderBy(asc(components.name), asc(environments.name));

  const tree = new Map<string, ProjectTree['components'][number]>();
  for (const { component, environment } of rows) {
    const entry = tree.get(component.id) ?? { ...component, environments: [] };
    if (environment) entry.environments.push(environment);
    tree.set(component.id, entry);
  }
  return { ...project, components: [...tree.values()] };
}

export async function listProjects(database: Database, userId: string): Promise<Project[]> {
  return database
    .select()
    .from(projects)
    .where(eq(projects.userId, userId))
    .orderBy(asc(projects.name));
}
