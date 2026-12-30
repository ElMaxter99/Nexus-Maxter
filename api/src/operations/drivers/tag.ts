import { and, eq } from 'drizzle-orm';
import { repositoryToken } from '../../connections/access';
import { versions } from '../../db/schema';
import { Problem } from '../../http/problem';
import { listRuns } from '../../providers/github';
import type { Services } from '../../services';
import { actionsDriver } from './actions';
import type { Driver, Operation, Task } from './driver';

/** GitHub starts the workflow by itself when the tag appears or PRE's branch moves, so it has to be found. */
export const tagDriver: Driver = {
  ...actionsDriver,

  async launch() {
    throw new Problem('notSupported', { reason: 'workflow' });
  },

  async follow(task) {
    if (task.operation.externalId) return actionsDriver.follow(task);
    const externalId = await findRun(task);
    if (!externalId) return { outcome: 'running', stages: [] };
    const progress = await actionsDriver.follow({
      ...task,
      operation: { ...task.operation, externalId },
    });
    return { ...progress, externalId };
  },
};

async function findRun({ services, component, environment, operation }: Task) {
  const { userId, repository } = component;
  const place =
    operation.environment === 'pre'
      ? { workflow: environment.workflow, ref: environment.branch }
      : { workflow: await workflowOfVersion(services, operation), ref: operation.version };
  if (!place.workflow) return null;
  const token = await repositoryToken(services, userId, repository, { actions: 'read' });
  const runs = await listRuns(token, repository, place.workflow);
  const started = runs.find(
    ({ event, head_branch, head_sha }) =>
      event === 'push' && head_branch === place.ref && head_sha === operation.commit,
  );
  return started ? String(started.id) : null;
}

async function workflowOfVersion({ database }: Services, { userId, targetId }: Operation) {
  const [version] = await database
    .select({ workflow: versions.workflow })
    .from(versions)
    .where(and(eq(versions.userId, userId), eq(versions.id, targetId ?? '')));
  return version?.workflow ?? null;
}
