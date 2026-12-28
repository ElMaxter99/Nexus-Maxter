import { and, desc, eq, isNotNull, isNull, lt, notExists } from 'drizzle-orm';
import { scheduleRuns, schedules } from '../db/schema';
import { Problem } from '../http/problem';
import type { Services } from '../services';
import { detailsOfRun, isWaiting } from './run-description';
import { describeOwner } from './schedules';

const RETENTION_DAYS = 365;

export async function describePastRun(services: Services, userId: string, id: string) {
  const { database } = services;
  const [run] = await database
    .select()
    .from(scheduleRuns)
    .where(and(eq(scheduleRuns.userId, userId), eq(scheduleRuns.id, id)));
  if (!run) throw new Problem('notFound');
  const [[last], { deleted, ...schedule }] = await Promise.all([
    database
      .select({ id: scheduleRuns.id })
      .from(scheduleRuns)
      .where(and(eq(scheduleRuns.userId, userId), eq(scheduleRuns.scheduleId, run.scheduleId)))
      .orderBy(desc(scheduleRuns.plannedAt))
      .limit(1),
    describeOwner(services, userId, run.scheduleId),
  ]);
  return {
    run: await detailsOfRun(services, run, { last: last?.id === id }),
    componentId: run.componentId,
    schedule: { ...schedule, deleted },
    /** What came later may have replaced it, so it can no longer be decided on. */
    current: (last?.id === id || isWaiting(run)) && !deleted,
  };
}

export async function purgeRuns({ database, now }: Services) {
  const limit = new Date(now().getTime() - RETENTION_DAYS * 86_400_000);
  await database
    .delete(scheduleRuns)
    .where(and(lt(scheduleRuns.plannedAt, limit), isNull(scheduleRuns.attemptAt)));
  await database.delete(schedules).where(
    and(
      isNotNull(schedules.deletedAt),
      notExists(
        database
          .select({ id: scheduleRuns.id })
          .from(scheduleRuns)
          .where(
            and(
              eq(scheduleRuns.userId, schedules.userId),
              eq(scheduleRuns.scheduleId, schedules.id),
            ),
          ),
      ),
    ),
  );
}
