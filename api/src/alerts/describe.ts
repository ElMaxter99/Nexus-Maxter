import { and, eq } from 'drizzle-orm';
import { projects } from '../db/schema';
import { componentLabel, shortCommit, versionLabel } from '../domain/names';
import type { Blocker } from '../domain/rules';
import type { Component, Environment, LogLine, Task } from '../operations/drivers/driver';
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
};

export async function describeFailure(
  { services, component, environment, operation }: Task,
  log: LogLine[],
): Promise<Alert> {
  const stage = operation.stages.find(({ status }) => status === 'failed');
  return {
    userId: operation.userId,
    key: `failure:${operation.id}`,
    content: {
      kind: 'failure',
      component: await labelOf(services, component),
      environment: operation.environment,
      version: versionLabel(operation.version, operation.commit),
      stage: stage
        ? (stageNames[stage.id] ?? stage.name)
        : `Desplegar en ${operation.environment.toUpperCase()}`,
      at: (operation.finishedAt ?? services.now()).toISOString(),
      activeVersion: activeVersion(environment),
      log: aroundFailure(log).map((line) => ({ ...line, text: line.text.slice(0, LINE_LENGTH) })),
      path: `/operations/${operation.id}`,
    },
  };
}

export async function describeSuccess({ services, component, operation }: Task): Promise<Alert> {
  return {
    userId: operation.userId,
    key: `success:${operation.id}`,
    content: {
      kind: 'success',
      component: await labelOf(services, component),
      environment: operation.environment,
      version: versionLabel(operation.version, operation.commit),
      previousVersion: versionLabel(operation.replacedVersion, operation.replacedCommit),
      at: (operation.finishedAt ?? services.now()).toISOString(),
      path: `/operations/${operation.id}`,
    },
  };
}

export async function describeApproval({ services, component, operation }: Task): Promise<Alert> {
  return {
    userId: operation.userId,
    key: `approval:${operation.id}`,
    content: {
      kind: 'approval',
      component: await labelOf(services, component),
      environment: operation.environment,
      version: versionLabel(operation.version, operation.commit),
      activeVersion: versionLabel(operation.replacedVersion, operation.replacedCommit),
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
  return {
    userId,
    key: `schedule:${id}:${nextRunAt.getTime()}`,
    content: {
      kind: 'notDeployed',
      component: await labelOf(services, component),
      environment: environment.name,
      version: branch ?? version ?? shortCommit(commit ?? ''),
      reasons: blockers,
      at: nextRunAt.toISOString(),
      activeVersion: activeVersion(environment),
      path: `/schedules/${id}`,
    },
  };
}

export function aroundFailure(log: LogLine[]): LogLine[] {
  const last = log.findLastIndex(({ failed }) => failed);
  if (last < 0) return log.slice(-(LINES_BEFORE + LINES_AFTER + 1));
  return log.slice(Math.max(0, last - LINES_BEFORE), last + LINES_AFTER + 1);
}

async function labelOf({ database }: Services, component: Component) {
  const [project] = await database
    .select({ name: projects.name })
    .from(projects)
    .where(and(eq(projects.userId, component.userId), eq(projects.id, component.projectId)));
  return project ? componentLabel(project.name, component.name) : component.name;
}

const activeVersion = ({ deployedVersion, deployedCommit }: Environment) =>
  versionLabel(deployedVersion, deployedCommit);
