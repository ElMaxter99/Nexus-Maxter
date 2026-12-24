import { and, desc, eq } from 'drizzle-orm';
import { operations } from '../db/schema';
import type { Services } from '../services';
import { getComponent } from './components';
import type { Operation } from './drivers/driver';
import { withNumbers } from './numbers';
import { followOperation, getTask } from './operations';

/** An operation with what came before it in PRE and what follows in PRO. */
export async function describeOperation(services: Services, userId: string, id: string) {
  const { operation, staleReason } = await followOperation(services, userId, id);
  const [{ component, environments }, source, next] = await Promise.all([
    getComponent(services, userId, operation.componentId),
    operation.sourceId
      ? getTask(services, userId, operation.sourceId).then((task) => task.operation)
      : null,
    findNext(services, operation),
  ]);
  const { name, target, repository, externalId } = component;
  const url = environments.find((environment) => environment.name === operation.environment)?.url;
  const production = environments.find((environment) => environment.name === 'pro');
  const isPending = next !== null || production?.deployedCommit !== operation.commit;
  const needsApproval =
    operation.kind === 'deploy' &&
    operation.environment === 'pre' &&
    (target === 'server' || target === 'mobile') &&
    Boolean(production?.requiresApproval) &&
    isPending;
  const [numbered = operation] = await withNumbers(services, component, [operation]);
  return {
    ...visible(numbered),
    staleReason,
    component: {
      id: component.id,
      name,
      target,
      repository,
      packageName: target === 'npm' ? externalId : null,
    },
    siteUrl: url ?? null,
    source: source && {
      stages: source.stages,
      createdAt: source.createdAt,
      finishedAt: source.finishedAt,
    },
    nextId: next,
    needsApproval,
  };
}

export function visible<Row extends Operation>({
  userId: _,
  idempotencyKey: __,
  switchRequested: ___,
  ...operation
}: Row) {
  return operation;
}

async function findNext({ database }: Services, { userId, id }: Operation) {
  const [next] = await database
    .select({ id: operations.id })
    .from(operations)
    .where(and(eq(operations.userId, userId), eq(operations.sourceId, id)))
    .orderBy(desc(operations.createdAt))
    .limit(1);
  return next?.id ?? null;
}
