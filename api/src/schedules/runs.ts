import { and, eq, isNotNull, lt, ne } from 'drizzle-orm';
import { describeRunProblem } from '../alerts/describe';
import { sendAlert } from '../alerts/outbox';
import { operations, scheduleRuns, schedules } from '../db/schema';
import { laterThatDay, nextRun } from '../domain/calendar';
import { type DeploymentFacts, evaluate, type RunReason, withRules } from '../domain/rules';
import { isMajor, tagOf, tipOf, type VersionCheck } from '../domain/version-plan';
import { Problem } from '../http/problem';
import { getEnvironment } from '../operations/components';
import { activeOperation } from '../operations/operations';
import { workedInPre } from '../operations/prepare';
import type { Services } from '../services';
import { createVersion } from '../versions/creation';
import {
  advanceRehearsal,
  getVersion,
  readPending,
  startRehearsal,
  type Version,
} from '../versions/rehearsal';
import { deploysWithTag, findSettings } from '../versions/settings';
import { openingFor, plannedFor } from './closed-times';
import { rulesFor } from './rules';
import { isLooking, type Run } from './run-description';
import type { DeploymentGateway } from './runner';
import { GRACE_MINUTES, matchesTag, type Schedule } from './schedules';
import { findPending } from './undeployed';

const MINUTE = 60_000;
const LEASE_MINUTES = 5;
const MERGES_PER_ATTEMPT = 2;

type Changes = Partial<typeof scheduleRuns.$inferInsert>;
type Step = { services: Services; gateway: DeploymentGateway; schedule: Schedule; run: Run };

/** Starts what a schedule had for now, and leaves it ready for the next time. */
export async function openRun(services: Services, schedule: Schedule): Promise<Run | null> {
  const { database, now } = services;
  const { userId, id: scheduleId, componentId, nextRunAt, deployTime, repeat } = schedule;
  await database
    .update(scheduleRuns)
    .set({ status: 'skipped', attemptAt: null })
    .where(
      and(
        eq(scheduleRuns.userId, userId),
        eq(scheduleRuns.scheduleId, scheduleId),
        eq(scheduleRuns.status, 'approval'),
      ),
    );
  /** Without a time to deploy, it is the tag that does it, so the version waits too. */
  const wanted = deployTime ? laterThatDay(nextRunAt, deployTime) : nextRunAt;
  const deploys = schedule.action === 'both' && (deployTime || !schedule.requireApproval);
  const planned = deploys ? await plannedFor(services, schedule, wanted) : null;
  const heldUntil = !deployTime && planned?.movedBy ? planned.deployAt : null;
  const [opened] = await database
    .insert(scheduleRuns)
    .values({
      userId,
      id: crypto.randomUUID(),
      scheduleId,
      componentId,
      action: schedule.action,
      environment: schedule.environment,
      status: heldUntil ? 'waiting' : 'creating',
      plannedAt: nextRunAt,
      ...(deployTime || heldUntil ? planned : {}),
      startedAt: heldUntil ?? nextRunAt,
      attemptAt: heldUntil ?? now(),
    })
    .onConflictDoNothing()
    .returning();
  if (opened && heldUntil) await replaceOlder(services, opened);
  const next = repeat === 'once' ? null : nextRun(schedule, now());
  await database
    .update(schedules)
    .set({
      lastRunAt: nextRunAt,
      lastDeploymentId: null,
      blockedBy: [],
      ...(next ? { nextRunAt: next, attemptAt: next } : { status: 'done' as const }),
    })
    .where(
      and(
        eq(schedules.userId, userId),
        eq(schedules.id, scheduleId),
        eq(schedules.nextRunAt, nextRunAt),
        eq(schedules.status, 'active'),
      ),
    );
  return opened ?? null;
}

/** Of what waits to be deployed, only the last one matters. */
const replaceOlder = ({ database }: Services, { userId, id, scheduleId, plannedAt }: Run) =>
  database
    .update(scheduleRuns)
    .set({ status: 'replaced', attemptAt: null })
    .where(
      and(
        eq(scheduleRuns.userId, userId),
        eq(scheduleRuns.scheduleId, scheduleId),
        eq(scheduleRuns.status, 'waiting'),
        ne(scheduleRuns.id, id),
        lt(scheduleRuns.plannedAt, plannedAt),
      ),
    );

export async function advanceRun(
  services: Services,
  gateway: DeploymentGateway,
  schedule: Schedule,
  { attemptAt, ...run }: Run,
) {
  const lease = new Date(services.now().getTime() + LEASE_MINUTES * MINUTE);
  if (!attemptAt) return;
  const [claimed] = await services.database
    .update(scheduleRuns)
    .set({ attemptAt: lease })
    .where(and(isRun(run), eq(scheduleRuns.attemptAt, attemptAt)))
    .returning();
  if (!claimed) return;
  const step = { services, gateway, schedule, run: claimed };
  try {
    if (claimed.status === 'creating') await create(step);
    else if (claimed.status === 'staging') await stage(step);
    else if (claimed.status === 'waiting') await (claimed.taggedAt ? deploy(step) : resume(step));
    else if (claimed.status === 'unchanged') await lookAgain(step);
    else await save(step, { attemptAt: null });
  } catch (error) {
    console.error('Scheduled version could not advance', error);
    if (claimed.status === 'unchanged') return void (await soon(step));
    const permanent = error instanceof Problem && error.code === 'notSupported';
    await (permanent ? fail(step, 'notSupported') : wait(step, 'unavailable'));
  }
}

/** The rules may leave the version for later, before it even exists. */
async function resume(step: Step) {
  const { services, schedule, run } = step;
  if (await postpone(step)) return;
  const isNextDue = schedule.status === 'active' && schedule.nextRunAt <= services.now();
  if (isNextDue && !run.approved) return finish(step, { status: 'replaced' });
  if (await save(step, { status: 'creating', deployAt: null })) {
    await create({ ...step, run: { ...run, status: 'creating', deployAt: null } });
  }
}

/** Whether the rules do not let it be deployed now, so it waits until they do. */
async function postpone(step: Step) {
  const { services, run } = step;
  if (run.approved) return false;
  const { at, movedBy } = await openingFor(services, run, services.now());
  if (!movedBy) return false;
  if (!at) return fail(step, movedBy).then(() => true);
  await save(step, {
    status: 'waiting',
    deployAt: at,
    startedAt: at,
    attemptAt: at,
    movedFrom: run.movedFrom ?? run.deployAt ?? run.startedAt,
    movedBy,
    reason: null,
  });
  return true;
}

async function create(step: Step): Promise<unknown> {
  const { services, schedule, run } = step;
  const { userId, componentId } = run;
  const settings = await findSettings(services, userId, componentId);
  if (!settings || !matchesTag(schedule, settings)) return fail(step, 'notSupported');
  const isAutomatic = deploysWithTag(settings) && !schedule.requireApproval;
  if (isAutomatic && !isLate(services, run) && (await postpone(step))) return;
  if (!run.versionId) return rehearse(step);

  let version = await findVersion(services, run);
  if (!version) return again(step);
  for (let merge = 0; merge < MERGES_PER_ATTEMPT && version.status === 'rehearsing'; merge++) {
    await advanceRehearsal(services, userId, version.id);
    version = await getVersion(services, userId, version.id);
  }
  if (version.status === 'rehearsing') return soon(step);
  if (version.status === 'conflict') {
    const clash = version.merges.find(({ status }) => status === 'conflict');
    return fail(step, 'conflict', clash && [clash.into, clash.from]);
  }
  if (version.status !== 'ready') return settle(step, version);

  if (isLate(services, run)) return fail(step, run.reason ?? 'missed');
  const pending = version.checks.find(({ blocking, status }) => blocking && status !== 'passed');
  if (pending?.name === 'changelog') return soon(step, { versionId: null, reason: 'unavailable' });
  if (pending?.status === 'running' || pending?.status === 'unknown') {
    await advanceRehearsal(services, userId, version.id);
    return wait(step, pending.status === 'running' ? 'ciRunning' : 'unavailable');
  }
  if (pending) return fail(step, reasons[pending.name] ?? 'tagWorkflow');

  if (deploysWithTag(settings)) {
    if (schedule.requireApproval && !run.approved) return askApproval(step);
    const verdict = await judge(step, tipOf(version, version.target));
    if (verdict.kind === 'waiting') return wait(step, verdict.blockers[0] ?? 'unavailable');
    if (verdict.kind === 'blocked') return fail(step, verdict.blockers[0] ?? 'unavailable');
  }
  if (!(await isHeld(step))) return;
  try {
    await createVersion(services, {
      userId,
      id: version.id,
      deployPre: false,
      idempotencyKey: keyOf(run, 'pro'),
    });
  } catch (error) {
    if (!(error instanceof Problem && error.code === 'deploymentInProgress')) throw error;
    return wait(step, 'deploymentInProgress');
  }
  return settle(step, await getVersion(services, userId, version.id));
}

function settle(step: Step, version: Version) {
  if (version.status === 'created') return created(step, version);
  const { reason = 'protected' } = version.refusal ?? {};
  return reason === 'moved' ? again(step) : fail(step, reason);
}

async function askApproval(step: Step) {
  const saved = await finish(step, { status: 'approval', reason: null });
  if (saved) await alert(step, 'approval');
}

/** The rules of the user, when creating the tag is already deploying it. */
async function judge({ services, schedule, run }: Step, commit: string) {
  const { userId, componentId } = run;
  const conditions = await conditionsOf(services, schedule, { requirePre: false });
  const facts: DeploymentFacts = {
    ci: 'passed',
    workedInPre: await workedInPre(services, userId, componentId, commit),
    inProgress: Boolean(await activeOperation(services, userId, componentId, 'pro')),
    version: 'available',
    serverOffline: false,
    retired: false,
  };
  return evaluate('pro', conditions, facts);
}

const conditionsOf = async (
  services: Services,
  { userId, componentId, requireIdle, ...schedule }: Schedule,
  { requirePre = schedule.requirePre } = {},
) =>
  withRules(
    { requireCi: false, requirePre, requireIdle },
    (await rulesFor(services, userId, componentId)).map(({ kind }) => kind),
  );

const reasons: Partial<Record<VersionCheck['name'], RunReason>> = { ci: 'ciFailed', tag: 'taken' };

async function rehearse(step: Step) {
  const { services, schedule, run } = step;
  if (isLate(services, run)) return fail(step, run.reason ?? 'missed');
  const { userId, componentId } = run;
  const { latest, unchanged, prepared, recommended, choices } = await readPending(
    services,
    userId,
    componentId,
  );
  if (unchanged) {
    const pending = run.deployAt && (await findPending(services, run, latest));
    if (pending) return deployExisting(step, pending);
    const { deployAt } = run;
    return save(step, {
      status: 'unchanged',
      previousTag: latest,
      ...(deployAt && deployAt > services.now()
        ? { startedAt: deployAt, attemptAt: deployAt }
        : { attemptAt: null }),
    });
  }
  const level =
    schedule.level === 'patch' || schedule.level === 'minor' ? schedule.level : recommended;
  const number = prepared ?? choices[level];
  if (isMajor(number, latest)) {
    await finish(step, { status: 'review', tag: tagOf(number, latest), previousTag: latest });
    return alert(step, 'review');
  }
  const { id } = await startRehearsal(services, userId, componentId, level, 'schedule');
  const { tag, previousTag } = await getVersion(services, userId, id);
  return soon(step, { versionId: id, tag, previousTag });
}

/** Somebody may have created one between the time to create and the time to deploy. */
async function lookAgain(step: Step) {
  const { services, run } = step;
  if (isLate(services, run)) return finish(step, {});
  const { latest } = await readPending(services, run.userId, run.componentId);
  const pending = await findPending(services, run, latest);
  return pending ? deployExisting(step, pending) : finish(step, {});
}

async function deployExisting(step: Step, version: Changes) {
  await replaceOlder(step.services, step.run);
  return prepare(step, version);
}

async function created(step: Step, version: Version) {
  const { services, run } = step;
  await replaceOlder(services, run);
  const commit = tipOf(version, version.target);
  const values = { tag: version.tag, commit, taggedAt: version.finishedAt, reason: null };
  if (deploysWithTag(version)) {
    const [operation] = await services.database
      .select({ id: operations.id })
      .from(operations)
      .where(
        and(
          eq(operations.userId, run.userId),
          eq(operations.environment, 'pro'),
          eq(operations.targetId, version.id),
        ),
      );
    return finish(step, { ...values, status: 'launched', operationId: operation?.id ?? null });
  }
  if (!run.deployAt) return finish(step, { ...values, status: 'created' });
  return prepare(step, values);
}

/** The version exists, so what is left is to deploy it. */
async function prepare(step: Step, values: Changes) {
  const { services, schedule, run } = step;
  const { requirePre } = await conditionsOf(services, schedule);
  return requirePre && (await deploysToPre(services, run))
    ? soon(step, { ...values, status: 'staging', startedAt: services.now() })
    : save(step, { ...values, ...waitFor(services, run.deployAt ?? services.now()) });
}

const deploysToPre = (services: Services, { userId, componentId }: Run) =>
  getEnvironment(services, userId, componentId, 'pre').then(
    () => true,
    () => false,
  );

/** From the time to deploy on, or from now when it has already passed. */
function waitFor({ now }: Services, deployAt: Date) {
  const from = deployAt > now() ? deployAt : now();
  return { status: 'waiting' as const, startedAt: from, attemptAt: from };
}

async function stage(step: Step) {
  const { services, run } = step;
  if (run.preOperationId) {
    const [operation] = await services.database
      .select({ status: operations.status })
      .from(operations)
      .where(and(eq(operations.userId, run.userId), eq(operations.id, run.preOperationId)));
    if (operation?.status === 'running') return soon(step);
    if (operation?.status !== 'succeeded') return fail(step, 'preFailed');
    return save(step, waitFor(services, run.deployAt ?? services.now()));
  }
  const outcome = await launch(step, 'pre');
  if (!outcome) return;
  if (outcome.kind === 'started') return soon(step, { preOperationId: outcome.deploymentId });
  const reason = outcome.blockers[0] ?? 'unavailable';
  return outcome.kind === 'waiting' ? wait(step, reason) : fail(step, reason);
}

async function deploy(step: Step) {
  const { services, run } = step;
  if (isLate(services, run)) return fail(step, run.reason ?? 'missed');
  const known = await step.gateway.findStarted(services, run.userId, keyOf(run, 'pro'));
  if (!known && (await postpone(step))) return;
  const outcome = await launch(step, 'pro');
  if (!outcome) return;
  if (outcome.kind === 'started') {
    return finish(step, { status: 'launched', operationId: outcome.deploymentId, reason: null });
  }
  const reason = outcome.blockers[0] ?? 'unavailable';
  return outcome.kind === 'waiting' ? wait(step, reason) : fail(step, reason);
}

/** Nothing comes back when someone decided something else before it could start. */
async function launch(step: Step, environment: 'pre' | 'pro') {
  const { services, gateway, schedule, run } = step;
  const { userId, componentId } = run;
  const idempotencyKey = keyOf(run, environment);
  const known = await gateway.findStarted(services, userId, idempotencyKey);
  if (known) return { kind: 'started' as const, deploymentId: known };
  const conditions = await conditionsOf(services, schedule);
  let held = true;
  const outcome = await gateway.start(
    services,
    {
      userId,
      componentId,
      environment,
      ref: run.tag ?? '',
      expectedCommit: run.commit,
      requiresApproval: environment === 'pro' && schedule.requireApproval,
      idempotencyKey,
    },
    async (facts) => {
      held = await isHeld(step);
      return held ? evaluate(environment, conditions, facts) : { kind: 'waiting', blockers: [] };
    },
  );
  return held ? outcome : null;
}

async function isHeld({ services, run }: Step) {
  if (!run.attemptAt) return false;
  const [held] = await services.database
    .select({ id: scheduleRuns.id })
    .from(scheduleRuns)
    .where(
      and(
        isRun(run),
        eq(scheduleRuns.status, run.status),
        eq(scheduleRuns.attemptAt, run.attemptAt),
      ),
    );
  return Boolean(held);
}

/** PRE can be tried again from here, but PRO only starts once for each version. */
const keyOf = ({ id, startedAt }: Run, environment: 'pre' | 'pro') =>
  environment === 'pro' ? `run:${id}:pro` : `run:${id}:pre:${startedAt.getTime()}`;

export const runIn = (idempotencyKey: string | null) =>
  /^run:([^:]+):pro$/.exec(idempotencyKey ?? '')?.[1] ?? null;

const isLate = ({ now }: Services, { startedAt }: Run) =>
  now().getTime() > startedAt.getTime() + GRACE_MINUTES * MINUTE;

async function wait(step: Step, reason: RunReason) {
  return isLate(step.services, step.run) ? fail(step, reason) : soon(step, { reason });
}

const soon = (step: Step, changes: Changes = {}) =>
  save(step, { attemptAt: new Date(step.services.now().getTime() + MINUTE), ...changes });

/** What was rehearsed is no longer there, so it is rehearsed again. */
const again = (step: Step) => soon(step, { versionId: null });

const finish = (step: Step, changes: Changes) => save(step, { attemptAt: null, ...changes });

async function fail(step: Step, reason: RunReason, branches?: string[]) {
  const { services, schedule, run } = step;
  const failed = await finish(step, { status: 'failed', reason, branches: branches ?? null });
  if (!failed) return;
  await services.database
    .update(schedules)
    .set({ status: 'blocked' })
    .where(
      and(
        eq(schedules.userId, run.userId),
        eq(schedules.id, schedule.id),
        eq(schedules.status, 'done'),
      ),
    );
  await alert(step, reason, branches);
}

async function alert(
  { services, run }: Step,
  reason: RunReason | 'review' | 'approval',
  branches: string[] = [],
) {
  try {
    const [current] = await services.database.select().from(scheduleRuns).where(isRun(run));
    if (current)
      await sendAlert(services, await describeRunProblem(services, current, reason, branches));
  } catch (error) {
    console.error(error);
  }
}

/** Unless someone has decided something else about it in the meantime. */
async function save({ services, run }: Step, changes: Changes) {
  const [saved] = await services.database
    .update(scheduleRuns)
    .set(changes)
    .where(and(isRun(run), eq(scheduleRuns.status, run.status), isNotNull(scheduleRuns.attemptAt)))
    .returning({ id: scheduleRuns.id });
  return Boolean(saved);
}

const isRun = ({ userId, id }: Pick<Run, 'userId' | 'id'>) =>
  and(eq(scheduleRuns.userId, userId), eq(scheduleRuns.id, id));

async function findVersion(services: Services, { userId, versionId }: Run) {
  return getVersion(services, userId, versionId ?? '').catch(() => null);
}

type Decision = (
  services: Services,
  gateway: DeploymentGateway,
  schedule: Schedule,
  id: string,
) => Promise<void>;

export const deployRunNow: Decision = async (services, gateway, schedule, id) => {
  const run = await getRun(services, schedule, id);
  const now = services.now();
  const waiting = {
    startedAt: now,
    attemptAt: now,
    deployAt: now,
    movedFrom: null,
    movedBy: null,
    approved: true,
  };
  if (run.status === 'waiting') return decide(services, gateway, schedule, run, waiting);
  if (run.status !== 'approval') throw new Problem('alreadyDone');
  await decide(services, gateway, schedule, run, {
    status: 'creating',
    approved: true,
    versionId: null,
    startedAt: now,
    attemptAt: now,
  });
};

export const skipRun: Decision = async (services, _, schedule, id) => {
  const run = await getRun(services, schedule, id);
  if (run.status !== 'waiting' && run.status !== 'approval' && !isLooking(run)) {
    throw new Problem('alreadyDone');
  }
  await change(services, run, { status: 'skipped', attemptAt: null });
};

export const repeatRun: Decision = async (services, gateway, schedule, id) => {
  const run = await getRun(services, schedule, id);
  if (run.status !== 'failed' && run.status !== 'review') throw new Problem('alreadyDone');
  const now = services.now();
  const restart = {
    reason: null,
    branches: null,
    startedAt: now,
    attemptAt: now,
    movedFrom: null,
    movedBy: null,
    approved: run.approved || run.taggedAt !== null || !schedule.requireApproval,
  };
  await services.database
    .update(schedules)
    .set({ status: 'done' })
    .where(
      and(
        eq(schedules.userId, run.userId),
        eq(schedules.id, schedule.id),
        eq(schedules.status, 'blocked'),
      ),
    );
  await decide(
    services,
    gateway,
    schedule,
    run,
    run.taggedAt
      ? {
          ...restart,
          status: run.reason === 'preFailed' ? 'staging' : 'waiting',
          preOperationId: run.reason === 'preFailed' ? null : run.preOperationId,
          deployAt: now,
        }
      : { ...restart, status: 'creating', versionId: null },
  );
};

async function decide(
  services: Services,
  gateway: DeploymentGateway,
  schedule: Schedule,
  run: Run,
  changes: Changes,
) {
  await advanceRun(services, gateway, schedule, await change(services, run, changes));
}

async function change({ database }: Services, run: Run, changes: Changes) {
  const [changed] = await database
    .update(scheduleRuns)
    .set(changes)
    .where(and(isRun(run), eq(scheduleRuns.status, run.status)))
    .returning();
  if (!changed) throw new Problem('alreadyDone');
  return changed;
}

async function getRun({ database }: Services, { userId, id: scheduleId }: Schedule, id: string) {
  const [run] = await database
    .select()
    .from(scheduleRuns)
    .where(and(isRun({ userId, id }), eq(scheduleRuns.scheduleId, scheduleId)));
  if (!run || run.action === 'deploy') throw new Problem('notFound');
  return run;
}
