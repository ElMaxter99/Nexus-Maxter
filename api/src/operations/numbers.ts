import { and, desc, eq, isNotNull } from 'drizzle-orm';
import { deployments } from '../db/schema';
import type { Services } from '../services';
import type { EnvironmentName } from './components';
import type { Component, Operation } from './drivers/driver';

type Deployed = Pick<Component, 'userId' | 'id' | 'target'>;
type Released = { externalId: string; commit: string | null; number: number | null };
type Numbers = {
  next: number | null;
  ofDeployment: (externalId: string | null) => number | null;
  ofCommit: (commit: string | null, except?: string | null) => number | null;
};

/** What Vercel and Render deploy has no tag, so in PRO it is called by its number. */
export const showsNumber = (
  { target }: Pick<Component, 'target'>,
  { name }: { name: EnvironmentName },
) => name === 'pro' && (target === 'vercel' || target === 'render');

export async function readNumbers(
  { database }: Pick<Services, 'database'>,
  component: Deployed,
  environment: EnvironmentName,
): Promise<Numbers> {
  if (!showsNumber(component, { name: environment })) return numbersOf([], null);
  const released = await database
    .select({
      externalId: deployments.externalId,
      commit: deployments.commit,
      number: deployments.number,
    })
    .from(deployments)
    .where(
      and(
        eq(deployments.userId, component.userId),
        eq(deployments.componentId, component.id),
        eq(deployments.environment, environment),
        isNotNull(deployments.number),
      ),
    )
    .orderBy(desc(deployments.number));
  return numbersOf(released, (released[0]?.number ?? 0) + 1);
}

export async function withNumbers<Row extends Operation>(
  services: Pick<Services, 'database'>,
  component: Deployed,
  operations: Row[],
) {
  const inPro = operations.some(({ environment }) => environment === 'pro');
  const numbers = await readNumbers(services, component, inPro ? 'pro' : 'pre');
  return operations.map((operation) => ({
    ...operation,
    ...(operation.environment === 'pro'
      ? {
          number: numberOf(operation, numbers),
          replacedNumber: numbers.ofCommit(operation.replacedCommit, operation.externalId),
        }
      : { number: null, replacedNumber: null }),
  }));
}

function numberOf({ kind, status, targetId, externalId }: Operation, numbers: Numbers) {
  if (kind === 'rollback') return numbers.ofDeployment(targetId);
  const isOpen = status === 'running' || status === 'waiting';
  return numbers.ofDeployment(externalId) ?? (isOpen ? numbers.next : null);
}

const numbersOf = (released: Released[], next: number | null): Numbers => ({
  next,
  ofDeployment: (id) => released.find(({ externalId }) => externalId === id)?.number ?? null,
  ofCommit: (commit, except) =>
    released.find((release) => release.commit === commit && release.externalId !== except)
      ?.number ?? null,
});
