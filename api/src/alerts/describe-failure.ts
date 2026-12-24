import { and, eq } from 'drizzle-orm';
import { projects } from '../db/schema';
import type { LogLine, Task } from '../operations/drivers/driver';
import type { DeploymentFailure } from './failures';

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
): Promise<DeploymentFailure> {
  const [project] = await services.database
    .select({ name: projects.name })
    .from(projects)
    .where(and(eq(projects.userId, component.userId), eq(projects.id, component.projectId)));
  const stage = operation.stages.find(({ status }) => status === 'failed');
  return {
    userId: operation.userId,
    deploymentId: operation.id,
    component: project ? `${project.name} · ${component.name}` : component.name,
    environment: operation.environment,
    version: operation.version ?? shortCommit(operation.commit),
    stage: stage
      ? (stageNames[stage.id] ?? stage.name)
      : `Desplegar en ${operation.environment.toUpperCase()}`,
    failedAt: operation.finishedAt ?? services.now(),
    activeVersion:
      environment.deployedVersion ??
      (environment.deployedCommit && shortCommit(environment.deployedCommit)),
    log: aroundFailure(log).map((line) => ({ ...line, text: line.text.slice(0, LINE_LENGTH) })),
    path: `/operations/${operation.id}`,
  };
}

export function aroundFailure(log: LogLine[]): LogLine[] {
  const last = log.findLastIndex(({ failed }) => failed);
  if (last < 0) return log.slice(-(LINES_BEFORE + LINES_AFTER + 1));
  return log.slice(Math.max(0, last - LINES_BEFORE), last + LINES_AFTER + 1);
}

const shortCommit = (commit: string) => commit.slice(0, 7);
