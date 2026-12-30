import { and, desc, eq, isNull, lte, notExists, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { describeApproval, describeFailure, describeSuccess } from '../alerts/describe';
import { sendAlert } from '../alerts/outbox';
import { markActivityFailed } from '../audit/activity';
import { recordDeployment } from '../audit/deployments';
import type { Device } from '../auth/sessions';
import { environments, operations, type operationTriggers } from '../db/schema';
import { type Outcome, planStages } from '../domain/stages';
import { Problem } from '../http/problem';
import { recordDeployments } from '../projects/deployments';
import { refreshComponent } from '../projects/refresh';
import type { Services } from '../services';
import { forgetPause, pauseAutoDeploy, undoPause } from './auto-deploy';
import { type EnvironmentName, getEnvironment } from './components';
import { actionsDriver } from './drivers/actions';
import type { Component, Driver, Launch, Operation, Progress, Task } from './drivers/driver';
import { npmDriver } from './drivers/npm';
import { renderDriver, renderStages } from './drivers/render';
import { tagDriver } from './drivers/tag';
import { vercelDriver, vercelStages } from './drivers/vercel';
import { type Plan, type PlanRequest, preparePlan } from './prepare';
import { releaseStage, releaseStages, waitsForNpm } from './publication';

const REFRESH_EVERY_MS = 2_000;
const LAUNCH_GRACE_MS = 2 * 60_000;
const LONGEST_RUN_MS = 25 * 60 * 60_000;
const LONGEST_APPROVAL_MS = 30 * 24 * 60 * 60_000;

type Trigger = (typeof operationTriggers)[number];
export type StartRequest = PlanRequest & {
  userId: string;
  componentId: string;
  trigger?: Trigger;
  requiresApproval?: boolean;
  idempotencyKey?: string;
  device?: Device | undefined;
  review?: (plan: Plan) => Promise<boolean>;
};

export async function startDeployment(
  services: Services,
  request: StartRequest,
): Promise<{ operationId: string; deduplicated: boolean }> {
  const { userId, componentId, idempotencyKey, requiresApproval = false } = request;
  const known = idempotencyKey && (await findOperation(services, userId, idempotencyKey));
  if (known) return { operationId: known, deduplicated: true };

  const plan = await preparePlan(services, userId, componentId, request);
  if (plan.publication && request.trigger === 'schedule') {
    throw new Problem('notSupported', { reason: 'target' });
  }
  const accepted = request.review ? await request.review(plan) : requiresApproval || plan.ready;
  if (!accepted) throw new Problem('checksFailed');
  const row = {
    ...describePlan(services, plan),
    trigger: request.trigger ?? ('manual' as const),
    idempotencyKey: idempotencyKey ?? null,
    status: requiresApproval ? ('waiting' as const) : ('running' as const),
  };
  const [operation] = await services.database
    .insert(operations)
    .values(row)
    .onConflictDoNothing()
    .returning();
  if (!operation) {
    const winner = idempotencyKey && (await findOperation(services, userId, idempotencyKey));
    if (winner) return { operationId: winner, deduplicated: true };
    throw new Problem('deploymentInProgress');
  }
  const task = { services, ...plan, operation };
  if (requiresApproval) await alertApproval(task).catch(console.error);
  else await launch(task, request.device);
  return { operationId: operation.id, deduplicated: false };
}

function describePlan(services: Services, plan: Plan): Omit<Operation, 'trigger' | 'status'> {
  const { component, environment, candidate, kind, method } = plan;
  return {
    userId: component.userId,
    id: crypto.randomUUID(),
    componentId: component.id,
    environment: environment.name,
    kind,
    method,
    idempotencyKey: null,
    sourceId: null,
    ...candidate,
    replacedCommit: environment.deployedCommit,
    replacedVersion: environment.deployedVersion,
    externalId: null,
    attempt: 1,
    stages: plan.publication
      ? releaseStages(plan.publication)
      : initialStages(component, { method, environment: environment.name }),
    switchRequested: false,
    url: null,
    failure: null,
    createdAt: services.now(),
    checkedAt: null,
    finishedAt: null,
  };
}

function initialStages(component: Component, plan: Pick<Operation, 'method' | 'environment'>) {
  if (component.target === 'vercel') return planStages(vercelStages(plan));
  if (component.target === 'render') return planStages(renderStages(plan));
  return [];
}

function driverFor({
  component: { target },
  operation: { method },
}: Pick<Task, 'component' | 'operation'>): Driver {
  if (method === 'tag') return tagDriver;
  if (target === 'vercel') return vercelDriver;
  if (target === 'render') return renderDriver;
  if (target === 'npm') return npmDriver;
  return actionsDriver;
}

async function launch(
  task: Task,
  device: Device | undefined,
  start: () => Promise<Launch> = () => launchWith(task),
) {
  await recordDeployment(task, device).catch(console.error);
  const started = await start().catch(async (error) => {
    const failure = error instanceof Problem ? (error.details.reason ?? error.code) : 'unexpected';
    await finish(task, { outcome: 'failed', stages: task.operation.stages, failure });
    throw error;
  });
  const [operation] = await task.services.database
    .update(operations)
    .set({ externalId: started.externalId, url: started.url, attempt: started.attempt ?? 1 })
    .where(isOperation(task.operation))
    .returning();
  if (operation) await record({ ...task, operation }, 'running');
}

async function record({ services, component, operation }: Task, status: Outcome) {
  const { externalId, environment, commit, version, title, url, createdAt } = operation;
  const reusesDeployment = component.target === 'vercel' && operation.method === 'instant';
  if (!externalId || reusesDeployment) return;
  await recordDeployments(
    services,
    { userId: component.userId, componentId: component.id, environment },
    [{ externalId, commit, version, title, url, createdAt, status, branch: null }],
  );
}

const launchWith = (task: Task) => driverFor(task).launch(task);

const isOperation = ({ userId, id }: Pick<Operation, 'userId' | 'id'>) =>
  and(eq(operations.userId, userId), eq(operations.id, id));

export async function findOperation(
  { database }: Services,
  userId: string,
  idempotencyKey: string,
): Promise<string | null> {
  const [found] = await database
    .select({ id: operations.id })
    .from(operations)
    .where(and(eq(operations.userId, userId), eq(operations.idempotencyKey, idempotencyKey)));
  return found?.id ?? null;
}

export async function activeOperation(
  { database }: Services,
  userId: string,
  componentId: string,
  environment: EnvironmentName,
): Promise<string | null> {
  const [found] = await database
    .select({ id: operations.id })
    .from(operations)
    .where(
      and(
        eq(operations.userId, userId),
        eq(operations.componentId, componentId),
        eq(operations.environment, environment),
        eq(operations.status, 'running'),
      ),
    );
  return found?.id ?? null;
}

export async function listOperations({ database }: Services, userId: string, componentId: string) {
  return database
    .select()
    .from(operations)
    .where(and(eq(operations.userId, userId), eq(operations.componentId, componentId)))
    .orderBy(desc(operations.createdAt))
    .limit(20);
}

export async function getTask(services: Services, userId: string, id: string): Promise<Task> {
  const [operation] = await services.database
    .select()
    .from(operations)
    .where(isOperation({ userId, id }));
  if (!operation) throw new Problem('notFound');
  const { component, environment } = await getEnvironment(
    services,
    userId,
    operation.componentId,
    operation.environment,
  );
  return { services, component, environment, operation };
}

export async function followOperation(services: Services, userId: string, id: string) {
  const task = await getTask(services, userId, id);
  let staleReason: string | null = null;
  if (task.operation.status === 'running') {
    staleReason = await refresh(task).catch((error) => {
      if (!(error instanceof Problem)) throw error;
      return error.details.reason ?? error.code;
    });
  }
  const { operation } = await getTask(services, userId, id);
  return { operation, staleReason };
}

export async function refreshRunning(services: Services, limit = 10) {
  const running = await services.database
    .select({ userId: operations.userId, id: operations.id })
    .from(operations)
    .where(eq(operations.status, 'running'))
    .orderBy(operations.checkedAt)
    .limit(limit);
  for (const { userId, id } of running) {
    await getTask(services, userId, id).then(refresh).catch(console.error);
  }
}

async function refresh(task: Task): Promise<null> {
  const { services, operation, component } = task;
  const now = services.now();
  const claimed = await services.database
    .update(operations)
    .set({ checkedAt: now })
    .where(
      and(
        isOperation(operation),
        eq(operations.status, 'running'),
        or(
          isNull(operations.checkedAt),
          lte(operations.checkedAt, new Date(now.getTime() - REFRESH_EVERY_MS)),
        ),
      ),
    )
    .returning();
  if (claimed.length === 0) return null;

  const age = now.getTime() - operation.createdAt.getTime();
  const { stages } = operation;
  if (age > (waitsForNpm(operation) ? LONGEST_APPROVAL_MS : LONGEST_RUN_MS)) {
    await finish(task, { outcome: 'failed', stages, failure: 'expired' });
    return null;
  }
  const appearsLater = component.target === 'render' || operation.method === 'tag';
  if (!operation.externalId && (!appearsLater || age > LAUNCH_GRACE_MS)) {
    if (age > LAUNCH_GRACE_MS) {
      await finish(task, { outcome: 'failed', stages, failure: 'notStarted' });
    }
    return null;
  }
  const progress = await driverFor(task).follow(task);
  if (progress.outcome === 'running') {
    await services.database
      .update(operations)
      .set(changesOf(progress))
      .where(and(isOperation(operation), eq(operations.status, 'running')));
  } else {
    await finish(task, { ...progress, outcome: progress.outcome });
  }
  return null;
}

const changesOf = ({ outcome: _, ...changes }: Progress) => changes;

type Ending = Progress & { outcome: Exclude<Progress['outcome'], 'running'> };

async function finish(task: Task, progress: Ending) {
  const { services, component, environment, operation } = task;
  const now = services.now();
  const [finished] = await services.database
    .update(operations)
    .set({ ...changesOf(progress), status: progress.outcome, finishedAt: now })
    .where(and(isOperation(operation), eq(operations.status, 'running')))
    .returning();
  if (!finished) return;

  const succeeded = progress.outcome === 'succeeded';
  if (progress.outcome === 'failed') await markActivityFailed(services, operation.id);
  await services.database
    .update(environments)
    .set({
      lastStatus: progress.outcome,
      ...(succeeded && {
        deployedId: finished.externalId,
        deployedCommit: operation.commit,
        deployedVersion: operation.version,
        deployedAt: now,
      }),
    })
    .where(
      and(
        eq(environments.userId, component.userId),
        eq(environments.componentId, component.id),
        eq(environments.name, environment.name),
      ),
    );
  await record({ ...task, operation: finished }, progress.outcome);
  await settleAutoDeploy(task, succeeded).catch(console.error);
  if (succeeded) await requestApproval(task);
  await alertOutcome({ ...task, operation: finished }).catch(console.error);
  await refreshComponent(services, component.userId, component.id).catch(console.error);
}

async function alertOutcome(task: Task) {
  const { status } = task.operation;
  if (status === 'succeeded') await sendAlert(task.services, await describeSuccess(task));
  if (status !== 'failed') return;
  const log = await readLog(task, null).catch(() => null);
  await sendAlert(task.services, await describeFailure(task, log ?? []));
}

const alertApproval = async (task: Task) => sendAlert(task.services, await describeApproval(task));

async function settleAutoDeploy(task: Task, succeeded: boolean) {
  const { component, operation } = task;
  if (operation.kind === 'rollback') {
    if (!succeeded) await undoPause(task);
    else if (component.target === 'vercel') await pauseAutoDeploy(task);
  } else if (succeeded && component.target === 'vercel' && operation.environment === 'pro') {
    await forgetPause(task);
  }
}

async function requestApproval({ services, component, operation }: Task) {
  if (operation.environment !== 'pre' || operation.kind !== 'deploy') return;
  // The tag already sends that version to PRO.
  if (operation.method === 'tag') return;
  const byWorkflow = component.target === 'server' || component.target === 'mobile';
  if (!byWorkflow) return;
  const pro = await getEnvironment(services, component.userId, component.id, 'pro').catch(
    () => undefined,
  );
  if (!pro?.environment.requiresApproval) return;
  if (pro.environment.deployedCommit === operation.commit) return;
  await services.database
    .update(operations)
    .set({ status: 'cancelled', finishedAt: services.now() })
    .where(
      and(
        eq(operations.userId, component.userId),
        eq(operations.componentId, component.id),
        eq(operations.environment, 'pro'),
        eq(operations.status, 'waiting'),
        eq(operations.trigger, 'manual'),
      ),
    );
  const waiting: Operation = {
    ...operation,
    id: crypto.randomUUID(),
    environment: 'pro',
    status: 'waiting',
    trigger: 'manual',
    idempotencyKey: null,
    sourceId: operation.id,
    replacedCommit: pro.environment.deployedCommit,
    replacedVersion: pro.environment.deployedVersion,
    externalId: null,
    attempt: 1,
    stages: [],
    url: null,
    createdAt: services.now(),
    checkedAt: null,
    finishedAt: null,
  };
  await services.database.insert(operations).values(waiting);
  await alertApproval({
    services,
    component,
    environment: pro.environment,
    operation: waiting,
  }).catch(console.error);
}

const planOf = ({ component, operation }: Task): StartRequest => ({
  userId: component.userId,
  componentId: component.id,
  environment: operation.environment,
  ...(operation.kind === 'rollback' && operation.targetId
    ? { returnTo: operation.targetId }
    : { ref: operation.version ?? operation.commit }),
});

export async function approveOperation(task: Task, device: Device) {
  const { services, component, operation } = task;
  if (operation.status !== 'waiting') throw new Problem('alreadyDone');
  const plan = await preparePlan(services, component.userId, component.id, planOf(task));
  if (plan.candidate.commit !== operation.commit || !plan.ready) throw new Problem('checksFailed');
  const { method, candidate, environment } = plan;
  const [approved] = await services.database
    .update(operations)
    .set({
      method,
      targetId: candidate.targetId,
      replacedCommit: environment.deployedCommit,
      replacedVersion: environment.deployedVersion,
      stages: initialStages(component, { method, environment: environment.name }),
      status: 'running',
      createdAt: services.now(),
    })
    .where(
      and(isOperation(operation), eq(operations.status, 'waiting'), nothingRunning(services, task)),
    )
    .returning();
  if (!approved) {
    const running = await activeOperation(
      services,
      component.userId,
      component.id,
      environment.name,
    );
    throw new Problem(running ? 'deploymentInProgress' : 'alreadyDone');
  }
  await launch({ ...task, environment, operation: approved }, device);
}

function nothingRunning({ database }: Services, { component, environment }: Task) {
  const others = alias(operations, 'others');
  return notExists(
    database
      .select({ id: others.id })
      .from(others)
      .where(
        and(
          eq(others.userId, component.userId),
          eq(others.componentId, component.id),
          eq(others.environment, environment.name),
          eq(others.status, 'running'),
        ),
      ),
  );
}

export async function rejectOperation({ services, operation }: Task) {
  const rejected = await services.database
    .update(operations)
    .set({ status: 'rejected', finishedAt: services.now() })
    .where(and(isOperation(operation), eq(operations.status, 'waiting')))
    .returning();
  if (rejected.length === 0) throw new Problem('alreadyDone');
}

export async function cancelOperation(task: Task) {
  const { operation } = task;
  if (operation.status !== 'running') throw new Problem('alreadyDone');
  if (waitsForNpm(operation)) {
    const now = task.services.now().toISOString();
    const stages = operation.stages.map((stage) =>
      stage.status === 'running'
        ? { ...stage, status: 'skipped' as const, finishedAt: now }
        : stage,
    );
    return finish(task, { outcome: 'cancelled', stages });
  }
  await driverFor(task).cancel(task);
}

export async function retryOperation(task: Task, device: Device): Promise<{ operationId: string }> {
  const { services, operation } = task;
  if (operation.status !== 'failed' && operation.status !== 'cancelled') {
    throw new Problem('alreadyDone');
  }
  const { retry } = driverFor(task);
  // The tag is already there, so all that can be repeated is the run that it started.
  const isTag = operation.method === 'tag';
  if (isTag && !operation.externalId) throw new Problem('notSupported', { reason: 'workflow' });
  if (!retry || !operation.externalId || (operation.status === 'cancelled' && !isTag)) {
    return startDeployment(services, { ...planOf(task), device });
  }
  const [again] = await services.database
    .insert(operations)
    .values({
      ...operation,
      id: crypto.randomUUID(),
      trigger: 'manual',
      idempotencyKey: null,
      status: 'running',
      stages: operation.stages.filter((stage) => stage === releaseStage(operation.stages)),
      failure: null,
      createdAt: services.now(),
      checkedAt: null,
      finishedAt: null,
    })
    .onConflictDoNothing()
    .returning();
  if (!again) throw new Problem('deploymentInProgress');
  const next = { ...task, operation: again };
  await launch(next, device, () => retry(next, operation));
  return { operationId: again.id };
}

export const readLog = (task: Task, stageId: string | null) =>
  task.operation.externalId ? driverFor(task).log(task, stageId) : Promise.resolve(null);
