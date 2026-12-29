import { and, desc, eq, inArray, isNotNull, isNull, ne, or } from 'drizzle-orm';
import { operations, scheduleRuns, type schedules } from '../db/schema';
import { laterThatDay } from '../domain/calendar';
import { listVersions } from '../domain/versions';
import { getComponent, listReleases } from '../operations/components';
import type { Operation } from '../operations/drivers/driver';
import { withNumbers } from '../operations/numbers';
import { followOperation } from '../operations/operations';
import type { Services } from '../services';
import { plannedFor } from './closed-times';

export type Run = typeof scheduleRuns.$inferSelect;
type Schedule = typeof schedules.$inferSelect;

const SHOWN_RUNS = 5;
const waitingStatuses: Run['status'][] = ['creating', 'approval', 'staging', 'waiting'];

/** It may still wait for its day after others have ended without anything new. */
export const isWaiting = (run: Pick<Run, 'status' | 'attemptAt'>) =>
  waitingStatuses.includes(run.status) || isLooking(run);

/** It had nothing to create, and at the time to deploy it looks for what others have created. */
export const isLooking = ({ status, attemptAt }: Pick<Run, 'status' | 'attemptAt'>) =>
  status === 'unchanged' && attemptAt !== null;

/** A version that waits matters more than looking for another one. */
const urgencyOf = (run: Run) => (isLooking(run) ? 1 : isWaiting(run) ? 2 : 0);

export type RunState =
  | Exclude<Run['status'], 'launched'>
  | 'looking'
  | 'deploying'
  | 'pending'
  | 'deployed'
  | 'returning'
  | 'retired';

/** What has happened with what the run launched. */
export type Launched<Found = Operation> = { deployment: Found | null; rollback: Found | null };

type Outcome = Pick<Operation, 'status'>;

export function stateOfRun(
  run: Pick<Run, 'status' | 'attemptAt'>,
  { deployment, rollback }: Launched<Outcome>,
): RunState {
  if (isLooking(run)) return 'looking';
  if (run.status !== 'launched') return run.status;
  if (!deployment || deployment.status === 'running') return 'deploying';
  if (deployment.status === 'waiting') return 'pending';
  if (deployment.status === 'rejected') return 'skipped';
  if (deployment.status !== 'succeeded') return 'failed';
  if (rollback?.status === 'running') return 'returning';
  return rollback?.status === 'succeeded' ? 'retired' : 'deployed';
}

const isUnfinished = (state: RunState) =>
  (
    [
      'creating',
      'approval',
      'staging',
      'waiting',
      'looking',
      'deploying',
      'pending',
      'returning',
    ] as const
  ).some((one) => one === state);

/** The last run of each schedule, as the list shows it. */
export async function currentRuns(services: Services, userId: string) {
  const runs = await services.database
    .select()
    .from(scheduleRuns)
    .where(and(eq(scheduleRuns.userId, userId), isVersion))
    .orderBy(desc(scheduleRuns.plannedAt));
  const latest = new Map<string, Run>();
  for (const run of runs) {
    const known = latest.get(run.scheduleId);
    if (!known || urgencyOf(run) > urgencyOf(known)) latest.set(run.scheduleId, run);
  }
  const launched = await readLaunched(services, userId, [...latest.values()]);
  return new Map(
    [...latest].map(([scheduleId, run]) => {
      const state = stateOfRun(run, launched(run));
      const { id, tag, plannedAt, deployAt, taggedAt, reason, branches } = run;
      return [
        scheduleId,
        {
          id,
          tag,
          plannedAt,
          deployAt,
          taggedAt,
          reason,
          branches,
          state,
          unfinished: isUnfinished(state),
        },
      ] as const;
    }),
  );
}

async function readLaunched(services: Services, userId: string, runs: Run[]) {
  const ids = [
    ...new Set(runs.filter(({ operationId }) => operationId).map((run) => run.componentId)),
  ];
  const found =
    ids.length > 0
      ? await services.database
          .select()
          .from(operations)
          .where(
            and(
              eq(operations.userId, userId),
              inArray(operations.componentId, ids),
              inArray(operations.environment, [...new Set(runs.map(placeOf))]),
            ),
          )
          .orderBy(desc(operations.createdAt))
      : [];
  return launchedBy(found);
}

type Findable = Pick<
  Operation,
  | 'id'
  | 'componentId'
  | 'environment'
  | 'kind'
  | 'trigger'
  | 'status'
  | 'commit'
  | 'replacedCommit'
  | 'externalId'
  | 'createdAt'
>;

/** Looks among the operations, from the last one, for those that have to do with each run. */
export function launchedBy<Found extends Findable>(found: Found[]) {
  return ({ action, operationId }: Pick<Run, 'action' | 'operationId'>): Launched<Found> => {
    const first = operationId ? found.find(({ id }) => id === operationId) : undefined;
    if (!first) return { deployment: null, rollback: null };
    const { commit, externalId } = first;
    const own = found.filter(
      ({ componentId, environment }) =>
        componentId === first.componentId && environment === first.environment,
    );
    /** Anyone can deploy the same commit by hand, but a version that is deployed again is the same. */
    const isAgain = (operation: Found) =>
      action !== 'deploy' || (externalId !== null && operation.externalId === externalId);
    const deployment =
      own.find(
        (operation) =>
          operation.kind === 'deploy' &&
          operation.commit === commit &&
          operation.trigger !== 'schedule' &&
          isAgain(operation) &&
          operation.createdAt >= first.createdAt,
      ) ?? first;
    const rollback =
      own.find(
        (operation) =>
          operation.kind === 'rollback' &&
          operation.replacedCommit === commit &&
          operation.createdAt >= deployment.createdAt &&
          (operation.status === 'running' || operation.status === 'succeeded'),
      ) ?? null;
    return { deployment, rollback };
  };
}

/** The last run with its steps, and how the previous ones ended. */
export async function describeRun(services: Services, schedule: Schedule) {
  const { userId, id: scheduleId } = schedule;
  const runs = await services.database
    .select()
    .from(scheduleRuns)
    .where(and(eq(scheduleRuns.userId, userId), eq(scheduleRuns.scheduleId, scheduleId)))
    .orderBy(desc(scheduleRuns.plannedAt))
    .limit(SHOWN_RUNS + 1);
  const run = runs.find((one) => urgencyOf(one) === 2) ?? runs.find(isLooking) ?? runs[0];
  if (!run) return { run: null, runs: [] };

  const shown = run.action !== 'deploy';
  const details = shown ? await detailsOfRun(services, run, { last: true }) : null;
  const past = shown ? runs.filter((one) => one !== run) : runs.slice(0, SHOWN_RUNS);
  const launched = await readLaunched(services, userId, past);
  return {
    run: details,
    runs: past.map((one) => ({
      id: one.id,
      action: one.action,
      plannedAt: one.plannedAt,
      tag: one.taggedAt ? one.tag : one.content,
      taggedAt: one.taggedAt,
      state: stateOfRun(one, launched(one)),
      reason: one.reason,
    })),
  };
}

/** A run with its steps, and with what is still possible to go back to. */
export async function detailsOfRun(services: Services, run: Run, { last }: { last: boolean }) {
  const { userId, componentId } = run;
  await followRunning(services, run);
  const { deployment, rollback } = (await readLaunched(services, userId, [run]))(run);
  const [staging] = run.preOperationId
    ? await services.database
        .select()
        .from(operations)
        .where(and(eq(operations.userId, userId), eq(operations.id, run.preOperationId)))
    : [];
  const { component, environments } = await getComponent(services, userId, componentId);
  const place = environments.find(({ name }) => name === placeOf(run));
  const state = stateOfRun(run, { deployment, rollback });
  const previous =
    place && state === 'deployed' && deployment?.commit === place.deployedCommit
      ? listVersions(
          component.target,
          await listReleases(services, place),
          place.deployedCommit,
          services.now(),
        ).find(({ commit, returnMethod }) => returnMethod && commit === deployment.replacedCommit)
      : undefined;
  const [numbered] = deployment ? await withNumbers(services, component, [deployment]) : [];
  const { id, action, plannedAt, deployAt, movedFrom, movedBy } = run;
  const { taggedAt, previousTag, reason, branches } = run;
  const before = last ? (place?.deployedVersion ?? previousTag) : previousTag;
  return {
    id,
    action,
    environment: placeOf(run),
    state,
    unfinished: isUnfinished(state),
    plannedAt,
    deployAt,
    movedFrom,
    movedBy,
    tag: run.tag ?? run.content ?? deployment?.version ?? null,
    previousTag: numbered ? (numbered.replacedVersion ?? previousTag) : before,
    reason,
    branches,
    taggedAt,
    staging: staging ? stepOf(staging) : null,
    deployment: deployment && stepOf(deployment),
    rollback: rollback && { ...stepOf(rollback), version: rollback.version },
    returnTo: previous?.externalId ?? null,
  };
}

const isVersion = or(isNull(scheduleRuns.action), ne(scheduleRuns.action, 'deploy'));
const placeOf = ({ environment }: Pick<Run, 'environment'>) => environment ?? 'pro';

const stepOf = ({ id, status, createdAt, finishedAt, url, externalId }: Operation) => ({
  id,
  status,
  createdAt,
  finishedAt,
  url,
  repeatable: externalId !== null,
});

async function followRunning(services: Services, { userId, componentId, tag, operationId }: Run) {
  if (!tag && !operationId) return;
  const running = await services.database
    .select({ id: operations.id })
    .from(operations)
    .where(
      and(
        eq(operations.userId, userId),
        eq(operations.componentId, componentId),
        eq(operations.status, 'running'),
      ),
    );
  for (const { id } of running) {
    await followOperation(services, userId, id).catch(console.error);
  }
}

/** A version that is already created keeps up with the new time of its schedule. */
export async function retimeRun(
  services: Services,
  { userId, id }: Pick<Schedule, 'userId' | 'id'>,
  changes: Pick<Schedule, 'action' | 'deployTime' | 'componentId'>,
) {
  const { database } = services;
  const waiting = and(
    eq(scheduleRuns.userId, userId),
    eq(scheduleRuns.scheduleId, id),
    or(
      inArray(scheduleRuns.status, waitingStatuses),
      and(eq(scheduleRuns.status, 'unchanged'), isNotNull(scheduleRuns.attemptAt)),
    ),
    isNotNull(scheduleRuns.deployAt),
  );
  const runs = await database.select().from(scheduleRuns).where(waiting);
  for (const run of runs) await retime(services, run, changes);
}

async function retime(
  services: Services,
  run: Run,
  { action, deployTime, componentId }: Pick<Schedule, 'action' | 'deployTime' | 'componentId'>,
) {
  const { userId } = run;
  const isUnchanged = run.status === 'unchanged';
  const stopped = run.taggedAt ? 'created' : isUnchanged ? 'unchanged' : 'skipped';
  const isSame = componentId === run.componentId;
  /** Its tag deploys, and that still waits for the rules. */
  if (isSame && !run.taggedAt && run.status === 'waiting' && action === 'both' && !deployTime)
    return;
  const planned =
    deployTime && isSame
      ? await plannedFor(services, run, laterThatDay(run.plannedAt, deployTime))
      : null;
  await services.database
    .update(scheduleRuns)
    .set(
      planned
        ? {
            ...planned,
            ...((run.status === 'waiting' || isUnchanged) && {
              startedAt: planned.deployAt,
              attemptAt: planned.deployAt,
            }),
          }
        : { status: stopped, attemptAt: null },
    )
    .where(and(eq(scheduleRuns.userId, userId), eq(scheduleRuns.id, run.id)));
}
