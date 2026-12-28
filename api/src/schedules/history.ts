import { and, desc, eq, gte, isNotNull, isNull, lt, notExists } from 'drizzle-orm';
import { z } from 'zod';
import { PAGE_SIZE, periodAndPage } from '../audit/paging';
import { components, operations, projects, scheduleRuns, schedules } from '../db/schema';
import { componentLabel } from '../domain/names';
import { Problem } from '../http/problem';
import type { Services } from '../services';
import { detailsOfRun, isWaiting, launchedBy, stateOfRun } from './run-description';
import { describeOwner } from './schedules';

const RETENTION_DAYS = 365;

/** What each result gathers, with the names that the history gives to it. */
const results = {
  succeeded: ['created', 'deployed', 'retired'],
  failed: ['failed'],
  unchanged: ['unchanged', 'skipped'],
  replaced: ['replaced'],
  waiting: ['approval', 'waiting', 'pending', 'review'],
} as const;
const resultNames = Object.keys(results) as (keyof typeof results)[];

export const runsQuery = periodAndPage
  .omit({ userId: true })
  .extend({ result: z.enum(resultNames).optional() });
export const historyQuery = runsQuery.extend({
  component: z.string().min(1).max(100).optional(),
});

/** How a run ended may change after it, so it is only known once it has been read. */
export function pageOf<Run extends { id: string; state: string }>(
  runs: Run[],
  { result, before, limit = PAGE_SIZE }: Omit<z.infer<typeof runsQuery>, 'since'>,
) {
  const states: readonly string[] | undefined = result && results[result];
  const found = states ? runs.filter(({ state }) => states.includes(state)) : runs;
  const from = before ? found.findIndex(({ id }) => id === before) + 1 : 0;
  return { entries: before && !from ? [] : found.slice(from, from + limit), total: found.length };
}

export async function listRuns(
  { database }: Services,
  userId: string,
  { component: componentId, since, ...page }: z.infer<typeof historyQuery>,
) {
  const own = eq(scheduleRuns.userId, userId);
  const [rows, launched, known] = await Promise.all([
    database
      .select({
        run: scheduleRuns,
        project: projects.name,
        component: components.name,
        target: components.target,
      })
      .from(scheduleRuns)
      .innerJoin(components, ofRun)
      .innerJoin(projects, ofComponent)
      .where(
        and(
          own,
          componentId ? eq(scheduleRuns.componentId, componentId) : undefined,
          since && gte(scheduleRuns.plannedAt, since),
        ),
      )
      .orderBy(desc(scheduleRuns.plannedAt), desc(scheduleRuns.id)),
    database
      .select({
        id: operations.id,
        componentId: operations.componentId,
        environment: operations.environment,
        kind: operations.kind,
        trigger: operations.trigger,
        status: operations.status,
        version: operations.version,
        commit: operations.commit,
        replacedCommit: operations.replacedCommit,
        externalId: operations.externalId,
        createdAt: operations.createdAt,
        finishedAt: operations.finishedAt,
      })
      .from(operations)
      .where(
        and(
          eq(operations.userId, userId),
          componentId ? eq(operations.componentId, componentId) : undefined,
          since && gte(operations.createdAt, since),
        ),
      )
      .orderBy(desc(operations.createdAt)),
    database
      .selectDistinct({ id: components.id, project: projects.name, component: components.name })
      .from(scheduleRuns)
      .innerJoin(components, ofRun)
      .innerJoin(projects, ofComponent)
      .where(own),
  ]);
  const find = launchedBy(launched);
  const runs = rows.map(({ run, project, component, target }) => {
    const { deployment, rollback } = find(run);
    const { id, action, environment, plannedAt, deployAt, taggedAt, reason } = run;
    return {
      id,
      component: componentLabel(project, component),
      target,
      action,
      environment: action === 'create' ? null : environment,
      tag: run.tag ?? run.content ?? deployment?.version ?? null,
      plannedAt,
      deployAt,
      taggedAt,
      endedAt: deployment?.finishedAt ?? taggedAt ?? plannedAt,
      reason,
      state: stateOfRun(run, { deployment, rollback }),
    };
  });
  return {
    ...pageOf(runs, page),
    any: known.length > 0,
    components: known
      .map(({ id, project, component }) => ({ id, name: componentLabel(project, component) }))
      .sort((one, other) => one.name.localeCompare(other.name, 'es')),
  };
}

const ofRun = and(
  eq(components.userId, scheduleRuns.userId),
  eq(components.id, scheduleRuns.componentId),
);
const ofComponent = and(
  eq(projects.userId, components.userId),
  eq(projects.id, components.projectId),
);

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
