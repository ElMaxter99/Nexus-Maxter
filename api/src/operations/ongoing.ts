import { and, desc, eq, inArray } from 'drizzle-orm';
import { type ComponentTree, findComponent } from '../db/projects';
import { deployments, operations } from '../db/schema';
import { Problem } from '../http/problem';
import { refreshComponent } from '../projects/refresh';
import type { Services } from '../services';
import { median } from './ci-runs';
import type { Component, Operation } from './drivers/driver';
import { readNumbers, withNumbers } from './numbers';
import { followOperation } from './operations';
import { needsPerson } from './publication';

const SAMPLES = 3;
const FRESH_FOR_MS = 20_000;
const OPEN = ['running', 'waiting'] as const;

/** What each component is deploying or has waiting for approval, whoever started it. */
export async function describeOngoing(
  services: Services,
  userId: string,
  components: ComponentTree[],
) {
  const found = await listOpen(services, userId, components);
  const running = found.filter(({ status }) => status === 'running');
  await Promise.all(running.map(({ id }) => followOperation(services, userId, id)));
  const current = running.length > 0 ? await listOpen(services, userId, components) : found;
  const ongoing = await Promise.all(
    components.map(async (component) => {
      const own = current.filter(({ componentId }) => componentId === component.id);
      const active = own.find(({ status }) => status === 'running');
      if (active) return describe(services, component, active);
      const outside = await findOutside(services, component);
      if (outside) return outside;
      const [waiting] = own;
      return waiting && describe(services, component, waiting);
    }),
  );
  return ongoing.flatMap((one) => one ?? []);
}

const listOpen = ({ database }: Services, userId: string, components: ComponentTree[]) =>
  database
    .select()
    .from(operations)
    .where(
      and(
        eq(operations.userId, userId),
        inArray(
          operations.componentId,
          components.map(({ id }) => id),
        ),
        inArray(operations.status, [...OPEN]),
      ),
    )
    .orderBy(desc(operations.createdAt));

async function describe(services: Services, component: Component, operation: Operation) {
  const [numbered] = await withNumbers(services, component, [operation]);
  const { id, componentId, environment, kind, status, version, commit, stages } = operation;
  return {
    componentId,
    id,
    environment,
    kind,
    status: needsPerson(operation) ? ('waiting' as const) : status,
    version,
    commit,
    number: numbered?.number ?? null,
    stages: stages.map((stage) => ({ id: stage.id, status: stage.status })),
    startedAt: operation.createdAt,
    usual: status === 'running' ? await usualDuration(services, operation) : null,
  };
}

/** How many seconds the last ones like it took. */
async function usualDuration(
  { database }: Services,
  { userId, componentId, environment, kind }: Operation,
) {
  const samples = await database
    .select({ from: operations.createdAt, to: operations.finishedAt })
    .from(operations)
    .where(
      and(
        eq(operations.userId, userId),
        eq(operations.componentId, componentId),
        eq(operations.environment, environment),
        eq(operations.kind, kind),
        eq(operations.status, 'succeeded'),
      ),
    )
    .orderBy(desc(operations.createdAt))
    .limit(SAMPLES);
  return median(
    samples.flatMap(({ from, to }) =>
      to ? [Math.round((to.getTime() - from.getTime()) / 1000)] : [],
    ),
  );
}

/** Whatever was launched outside Nexus is only known by asking its provider again. */
async function findOutside(services: Services, known: ComponentTree) {
  if (!runningEnvironment(known)) return undefined;
  const component = isFresh(services, known) ? known : await lookAgain(services, known);
  const environment = runningEnvironment(component);
  if (!environment) return undefined;
  if (environment.checkFailure) return { componentId: component.id, status: 'unknown' as const };
  const [deployment] = await services.database
    .select()
    .from(deployments)
    .where(
      and(
        eq(deployments.userId, component.userId),
        eq(deployments.componentId, component.id),
        eq(deployments.environment, environment.name),
        eq(deployments.status, 'running'),
      ),
    )
    .orderBy(desc(deployments.createdAt))
    .limit(1);
  if (!deployment) return undefined;
  const { version, commit, createdAt } = deployment;
  const { next } = await readNumbers(services, component, environment.name);
  return {
    componentId: component.id,
    id: null,
    environment: environment.name,
    kind: 'deploy' as const,
    status: 'running' as const,
    version,
    commit,
    number: next,
    stages: [],
    startedAt: createdAt,
    usual: null,
  };
}

const runningEnvironment = ({ environments }: ComponentTree) =>
  environments.find(({ lastStatus }) => lastStatus === 'running');

const isFresh = ({ now }: Services, { environments }: ComponentTree) =>
  environments.some(
    ({ attemptedAt }) => attemptedAt && now().getTime() - attemptedAt.getTime() < FRESH_FOR_MS,
  );

async function lookAgain(services: Services, component: ComponentTree) {
  try {
    await refreshComponent(services, component.userId, component.id);
  } catch (error) {
    if (!(error instanceof Problem)) throw error;
  }
  const found = await findComponent(services.database, component.userId, component.id);
  return found ?? component;
}
