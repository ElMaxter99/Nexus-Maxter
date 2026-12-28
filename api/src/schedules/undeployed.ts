import { and, desc, eq, inArray } from 'drizzle-orm';
import { operations, scheduleRuns, versions } from '../db/schema';
import { getEnvironment } from '../operations/components';
import { retiredCommits } from '../operations/retired';
import type { Services } from '../services';
import { describeLatest } from '../versions/rehearsal';
import type { Run } from './run-description';
import type { Schedule } from './schedules';

/** The last version, unless it is the one there or the one that was taken back. */
export async function findUndeployed(
  services: Services,
  {
    userId,
    componentId,
    environment: name,
  }: Pick<Schedule, 'userId' | 'componentId' | 'environment'>,
) {
  const [{ environment }, next] = await Promise.all([
    getEnvironment(services, userId, componentId, name),
    describeLatest(services, userId, componentId),
  ]);
  if (!next || next.tag === environment.deployedVersion) return null;
  if (next.commit === environment.deployedCommit) return null;
  const retired = await retiredCommits(services, environment);
  return retired.has(next.commit) ? null : next;
}

/** A version that somebody left ready and that nobody has deployed, nor decided not to. */
export async function findPending(services: Services, run: Run, latest: string | null) {
  const { userId, componentId, plannedAt } = run;
  const { database } = services;
  const place = { userId, componentId, environment: 'pro' as const };
  const { environment } = await getEnvironment(services, userId, componentId, 'pro');
  if (!latest || latest === environment.deployedVersion) return null;
  const next = await findUndeployed(services, place);
  if (!next) return null;
  const { tag, commit } = next;
  const [[decided], [tried], [created]] = await Promise.all([
    database
      .select({ id: scheduleRuns.id })
      .from(scheduleRuns)
      .where(
        and(
          eq(scheduleRuns.userId, userId),
          eq(scheduleRuns.componentId, componentId),
          eq(scheduleRuns.tag, tag),
          inArray(scheduleRuns.status, ['staging', 'waiting', 'skipped', 'launched']),
        ),
      )
      .limit(1),
    database
      .select({ id: operations.id })
      .from(operations)
      .where(
        and(
          eq(operations.userId, userId),
          eq(operations.componentId, componentId),
          eq(operations.environment, 'pro'),
          eq(operations.commit, commit),
        ),
      )
      .limit(1),
    database
      .select({ at: versions.finishedAt })
      .from(versions)
      .where(
        and(
          eq(versions.userId, userId),
          eq(versions.componentId, componentId),
          eq(versions.tag, tag),
          eq(versions.status, 'created'),
        ),
      )
      .orderBy(desc(versions.createdAt))
      .limit(1),
  ]);
  return decided || tried ? null : { tag, commit, taggedAt: created?.at ?? plannedAt };
}
