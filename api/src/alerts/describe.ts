import { and, eq, isNull, ne } from 'drizzle-orm';
import { type awaitedVersions, projects, scheduleRuns, schedules } from '../db/schema';
import { componentLabel, versionLabel } from '../domain/names';
import type { Blocker, RunReason } from '../domain/rules';
import type { AlertContent } from '../mail/messages';
import { getEnvironment } from '../operations/components';
import type { Component, Environment, LogLine, Task } from '../operations/drivers/driver';
import { readNumbers, withNumbers } from '../operations/numbers';
import type { Run } from '../schedules/run-description';
import type { Schedule } from '../schedules/schedules';
import type { Services } from '../services';
import type { Alert } from './outbox';

const LINES_BEFORE = 8;
const LINES_AFTER = 3;
const LINE_LENGTH = 300;

const stageNames: Record<string, string> = {
  build: 'Compilar',
  start: 'Arrancar servicio',
  domain: 'Cambiar dominio',
  verify: 'Comprobar web',
  npmApproval: 'Aprobar en npm',
  npmRelease: 'Comprobar en npm',
};

export async function describeFailure(task: Task, log: LogLine[]): Promise<Alert> {
  const { services, component, environment, operation } = task;
  const { version } = await versionsOf(task);
  const stage = operation.stages.find(({ status }) => status === 'failed');
  const wholeOperation =
    component.target === 'npm'
      ? 'Publicar en npm'
      : `Desplegar en ${operation.environment.toUpperCase()}`;
  return {
    userId: operation.userId,
    key: `failure:${operation.id}`,
    projectId: component.projectId,
    content: {
      kind: 'failure',
      component: await labelOf(services, component),
      environment: operation.environment,
      library: component.target === 'npm',
      version,
      stage: stage ? (stageNames[stage.id] ?? stage.name) : wholeOperation,
      at: (operation.finishedAt ?? services.now()).toISOString(),
      activeVersion: await activeVersion(services, component, environment),
      log: aroundFailure(log).map((line) => ({ ...line, text: line.text.slice(0, LINE_LENGTH) })),
      path: `/operations/${operation.id}`,
    },
  };
}

export async function describeSuccess(task: Task): Promise<Alert> {
  const { services, component, operation } = task;
  const { version, previous } = await versionsOf(task);
  return {
    userId: operation.userId,
    key: `success:${operation.id}`,
    projectId: component.projectId,
    content: {
      kind: 'success',
      component: await labelOf(services, component),
      environment: operation.environment,
      library: component.target === 'npm',
      version,
      previousVersion: previous,
      at: (operation.finishedAt ?? services.now()).toISOString(),
      path: `/operations/${operation.id}`,
      ...(isAutomatic(operation) && {
        automatic: true,
        path: await returnPath(services, operation),
      }),
    },
  };
}

const isAutomatic = ({ trigger, environment, kind }: Task['operation']) =>
  trigger === 'schedule' && environment === 'pro' && kind === 'deploy';

/** Where to go back from what was deployed with nobody around. */
async function returnPath(
  { database }: Services,
  { userId, id, componentId }: Task['operation'],
): Promise<`/${string}`> {
  const [run] = await database
    .select({ scheduleId: scheduleRuns.scheduleId })
    .from(scheduleRuns)
    .innerJoin(
      schedules,
      and(eq(schedules.userId, scheduleRuns.userId), eq(schedules.id, scheduleRuns.scheduleId)),
    )
    .where(
      and(
        eq(scheduleRuns.userId, userId),
        eq(scheduleRuns.operationId, id),
        ne(scheduleRuns.action, 'deploy'),
        isNull(schedules.deletedAt),
      ),
    );
  return run ? `/schedules/${run.scheduleId}` : `/components/${componentId}/history`;
}

export async function describeApproval(task: Task): Promise<Alert> {
  const { services, component, operation } = task;
  const { version, previous } = await versionsOf(task);
  return {
    userId: operation.userId,
    key: `approval:${operation.id}`,
    projectId: component.projectId,
    content: {
      kind: 'approval',
      component: await labelOf(services, component),
      environment: operation.environment,
      library: component.target === 'npm',
      version,
      activeVersion: previous,
      at: operation.createdAt.toISOString(),
      path: `/operations/${operation.id}`,
    },
  };
}

export async function describeNotDeployed(
  services: Services,
  { component, environment }: { component: Component; environment: Environment },
  { id, userId, branch, commit, version, nextRunAt }: Schedule,
  blockers: Blocker[],
): Promise<Alert> {
  const number = (await readNumbers(services, component, environment.name)).ofCommit(commit);
  return {
    userId,
    key: `schedule:${id}:${nextRunAt.getTime()}`,
    projectId: component.projectId,
    content: {
      kind: 'notDeployed',
      component: await labelOf(services, component),
      environment: environment.name,
      version: branch ?? versionLabel({ version, commit: commit ?? '', number }),
      reasons: blockers,
      at: nextRunAt.toISOString(),
      activeVersion: await activeVersion(services, component, environment),
      path: `/schedules/${id}`,
    },
  };
}

/** What a scheduled version could not do by itself. */
export async function describeRunProblem(
  services: Services,
  run: Run,
  reason: RunReason | 'review' | 'approval',
  branches: string[],
): Promise<Alert> {
  const { userId, id, componentId, scheduleId, plannedAt, deployAt, tag, taggedAt, startedAt } =
    run;
  const { component, environment } = await getEnvironment(services, userId, componentId, 'pro');
  const base = {
    component: await labelOf(services, component),
    environment: 'pro' as const,
    version: tag ?? '',
    at: plannedAt.toISOString(),
    activeVersion: await activeVersion(services, component, environment),
    path: `/schedules/${scheduleId}` as const,
  };
  const content = (): AlertContent => {
    if (reason === 'approval') return { ...base, kind: 'approval' };
    if (reason === 'review') {
      return {
        ...base,
        kind: 'review',
        path: `/components/${componentId}/versions/new?level=major`,
      };
    }
    if (taggedAt) {
      return {
        ...base,
        kind: 'notDeployed',
        reasons: [reason],
        at: (deployAt ?? plannedAt).toISOString(),
      };
    }
    return { ...base, kind: 'notCreated', reason, branches };
  };
  return {
    userId,
    key: `run:${id}:${startedAt.getTime()}:${reason}`,
    projectId: component.projectId,
    content: content(),
  };
}

/** A version that was waiting for its CI. */
export async function describeNotCreated(
  services: Services,
  { userId, componentId, versionId, tag, createdAt }: typeof awaitedVersions.$inferSelect,
  reason: RunReason,
): Promise<Alert> {
  const { component, environment } = await getEnvironment(services, userId, componentId, 'pro');
  return {
    userId,
    key: `awaited:${versionId}:${createdAt.getTime()}`,
    projectId: component.projectId,
    content: {
      kind: 'notCreated',
      component: await labelOf(services, component),
      environment: 'pro',
      version: tag,
      reason,
      branches: [],
      at: services.now().toISOString(),
      activeVersion: await activeVersion(services, component, environment),
      path: `/components/${componentId}/versions/new`,
    },
  };
}

export function aroundFailure(log: LogLine[]): LogLine[] {
  const last = log.findLastIndex(({ failed }) => failed);
  if (last < 0) return log.slice(-(LINES_BEFORE + LINES_AFTER + 1));
  return log.slice(Math.max(0, last - LINES_BEFORE), last + LINES_AFTER + 1);
}

export async function labelOf({ database }: Services, component: Component) {
  const [project] = await database
    .select({ name: projects.name })
    .from(projects)
    .where(and(eq(projects.userId, component.userId), eq(projects.id, component.projectId)));
  return project ? componentLabel(project.name, component.name) : component.name;
}

async function activeVersion(
  services: Services,
  component: Component,
  { name, deployedId, deployedVersion, deployedCommit }: Environment,
) {
  const { ofDeployment } = await readNumbers(services, component, name);
  return versionLabel({
    version: deployedVersion,
    commit: deployedCommit,
    number: ofDeployment(deployedId),
  });
}

export async function versionsOf({
  services,
  component,
  operation,
}: Pick<Task, 'services' | 'component' | 'operation'>) {
  const [numbered] = await withNumbers(services, component, [operation]);
  return {
    version: versionLabel({ ...operation, number: numbered?.number }),
    previous: versionLabel({
      version: operation.replacedVersion,
      commit: operation.replacedCommit,
      number: numbered?.replacedNumber,
    }),
  };
}
