import { and, desc, eq, gte, isNull, lt } from 'drizzle-orm';
import type { z } from 'zod';
import { nexusRuns, nexusSchedules } from '../db/schema';
import { Problem } from '../http/problem';
import { pageOf, type runsQuery } from '../schedules/history';
import type { Services } from '../services';
import { describeRun, type NexusRun } from './schedules';

const RETENTION_DAYS = 365;

export async function listNexusRuns(
  services: Services,
  { since, ...page }: z.infer<typeof runsQuery>,
) {
  const { database } = services;
  const [found, [any]] = await Promise.all([
    database
      .select()
      .from(nexusRuns)
      .where(since && gte(nexusRuns.plannedAt, since))
      .orderBy(desc(nexusRuns.plannedAt), desc(nexusRuns.id)),
    database.select({ id: nexusRuns.id }).from(nexusRuns).limit(1),
  ]);
  const runs = found.map((run) => ({
    ...describeRun(services, run),
    action: actionOf(run),
    endedAt: run.deployedAt ?? run.createdVersionAt ?? run.plannedAt,
  }));
  return { ...pageOf(runs, page), any: Boolean(any) };
}

export async function describePastNexusRun(services: Services, id: string) {
  const { database } = services;
  const [found] = await database
    .select({ run: nexusRuns, schedule: nexusSchedules })
    .from(nexusRuns)
    .leftJoin(nexusSchedules, eq(nexusSchedules.id, nexusRuns.scheduleId))
    .where(eq(nexusRuns.id, id));
  if (!found) throw new Problem('notFound');
  const { run, schedule } = found;
  const [last] = schedule
    ? await database
        .select({ id: nexusRuns.id })
        .from(nexusRuns)
        .where(eq(nexusRuns.scheduleId, schedule.id))
        .orderBy(desc(nexusRuns.plannedAt))
        .limit(1)
    : [];
  return {
    run: { ...describeRun(services, run), action: actionOf(run) },
    schedule,
    /** What came later may have replaced it, so it can no longer be decided on. */
    current: last?.id === id,
  };
}

/** The ones that created a version stay, because they tell that it was automatic. */
export async function purgeNexusRuns({ database, now }: Services) {
  const limit = new Date(now().getTime() - RETENTION_DAYS * 86_400_000);
  await database
    .delete(nexusRuns)
    .where(
      and(
        lt(nexusRuns.plannedAt, limit),
        isNull(nexusRuns.attemptAt),
        isNull(nexusRuns.createdVersionAt),
      ),
    );
}

/** The first ones did not keep it, and their schedule may no longer be there to ask. */
const actionOf = ({ action, deployAt, createdVersionAt }: NexusRun) =>
  action ?? (deployAt ? 'both' : createdVersionAt ? 'create' : 'deploy');
