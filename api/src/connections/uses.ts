import { and, asc, eq } from 'drizzle-orm';
import { components, projects } from '../db/schema';
import type { Services } from '../services';

export function listUses({ database }: Services, userId: string, connectionId: string) {
  return database
    .select({ component: components.name, project: projects.name })
    .from(components)
    .innerJoin(
      projects,
      and(eq(projects.userId, components.userId), eq(projects.id, components.projectId)),
    )
    .where(and(eq(components.userId, userId), eq(components.connectionId, connectionId)))
    .orderBy(asc(projects.name), asc(components.name));
}
