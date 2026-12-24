import { and, asc, eq, min, sql } from 'drizzle-orm';
import { environments, operations, users } from '../db/schema';
import type { Services } from '../services';
import { refreshComponent } from './refresh';

const REFRESH_EVERY_MS = 5 * 60_000;
const PER_ROUND = 2;

export async function refreshOldest(services: Services) {
  const { database, now } = services;
  const [running] = await database
    .select({ id: operations.id })
    .from(operations)
    .where(eq(operations.status, 'running'))
    .limit(1);
  if (running) return;

  const oldestCheck = min(environments.checkedAt);
  const limit = now().getTime() - REFRESH_EVERY_MS;
  const stale = await database
    .select({ userId: environments.userId, componentId: environments.componentId })
    .from(environments)
    .innerJoin(users, and(eq(users.id, environments.userId), eq(users.status, 'active')))
    .groupBy(environments.userId, environments.componentId)
    .having(sql`coalesce(${oldestCheck}, 0) <= ${limit}`)
    .orderBy(asc(environments.componentId));

  // A failed check keeps its old date, so taking the oldest would always pick the same ones.
  const minute = Math.floor(now().getTime() / 60_000);
  const first = (minute * PER_ROUND) % (stale.length || 1);
  const chosen = [...stale.slice(first), ...stale.slice(0, first)].slice(0, PER_ROUND);
  for (const { userId, componentId } of chosen) {
    await refreshComponent(services, userId, componentId).catch(console.error);
  }
}
