import { and, eq, inArray, isNotNull, or } from 'drizzle-orm';
import { scheduleRuns } from '../db/schema';
import { firstOpening } from '../domain/calendar';
import type { Services } from '../services';
import { rulesFor } from './rules';
import type { Run } from './run-description';

type Place = Pick<Run, 'userId' | 'componentId' | 'environment'>;

/** The first moment from this one on when the rules let PRO be deployed. */
export async function openingFor(
  services: Services,
  { userId, componentId, environment }: Place,
  moment: Date,
) {
  if (environment === 'pre') return { at: moment, movedBy: null };
  const rules = await rulesFor(services, userId, componentId);
  return firstOpening(moment, {
    avoidWeekends: rules.some(({ kind }) => kind === 'noProOnWeekends'),
    hours: rules.flatMap(({ closesAt, opensAt }) =>
      closesAt && opensAt ? [{ closesAt, opensAt }] : [],
    ),
  });
}

/** When a version is deployed, and when it would have been without the rules. */
export async function plannedFor(services: Services, place: Place, wanted: Date) {
  const { at, movedBy } = await openingFor(services, place, wanted);
  return at && movedBy
    ? { deployAt: at, movedFrom: wanted, movedBy }
    : { deployAt: wanted, movedFrom: null, movedBy: null };
}

/** What still has to come follows the new rules. What was due stays where they left it. */
export async function moveWaitingRuns(services: Services, userId: string) {
  const { database, now } = services;
  const runs = await database
    .select()
    .from(scheduleRuns)
    .where(
      and(
        eq(scheduleRuns.userId, userId),
        or(
          inArray(scheduleRuns.status, ['creating', 'staging', 'waiting']),
          and(eq(scheduleRuns.status, 'unchanged'), isNotNull(scheduleRuns.attemptAt)),
        ),
        isNotNull(scheduleRuns.deployAt),
      ),
    );
  for (const run of runs) {
    const { id, status, deployAt, movedFrom } = run;
    const wanted = movedFrom ?? deployAt;
    if (!wanted || wanted <= now()) continue;
    const planned = await plannedFor(services, run, wanted);
    await database
      .update(scheduleRuns)
      .set({
        ...planned,
        ...((status === 'waiting' || status === 'unchanged') && {
          startedAt: planned.deployAt,
          attemptAt: planned.deployAt,
        }),
      })
      .where(
        and(
          eq(scheduleRuns.userId, userId),
          eq(scheduleRuns.id, id),
          eq(scheduleRuns.status, status),
        ),
      );
  }
}
