import { and, asc, eq, min, sql } from 'drizzle-orm';
import { environments, operations, users } from '../db/schema';
import { waitsForNpm } from '../operations/publication';
import type { Services } from '../services';
import { refreshComponent } from './refresh';

const REFRESH_EVERY_MS = 5 * 60_000;
const PER_ROUND = 2;

export async function refreshOldest(services: Services) {
  const { database, now } = services;
  const running = await database
    .select({ stages: operations.stages })
    .from(operations)
    .where(eq(operations.status, 'running'));
  if (!running.every(waitsForNpm)) return;

  const lastAttempt = sql`coalesce(${min(environments.attemptedAt)}, 0)`;
  const stale = await database
    .select({ userId: environments.userId, componentId: environments.componentId })
    .from(environments)
    .innerJoin(users, and(eq(users.id, environments.userId), eq(users.status, 'active')))
    .groupBy(environments.userId, environments.componentId)
    .having(sql`${lastAttempt} <= ${now().getTime() - REFRESH_EVERY_MS}`)
    .orderBy(asc(lastAttempt), asc(environments.componentId))
    .limit(PER_ROUND);
  for (const { userId, componentId } of stale) {
    await refreshComponent(services, userId, componentId).catch(console.error);
  }
}
