import { and, desc, eq, inArray } from 'drizzle-orm';
import { type ComponentTree, findComponent } from '../db/projects';
import { deployments, operations, versions } from '../db/schema';
import { Problem } from '../http/problem';
import { refreshComponent } from '../projects/refresh';
import type { Services } from '../services';
import { median } from './ci-runs';
import type { EnvironmentName } from './components';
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
      const active = own.filter(({ status }) => status === 'running').toSorted(byEnvironment);
      const outside = await findOutside(services, component, active);
      if (outside.isUnknown && active.length === 0) {
        return [{ componentId: component.id, status: 'unknown' as const }];
      }
      const busy = [...active, ...outside.found].map(({ environment }) => environment);
      const waiting = own.find(
        ({ status, environment }) => status === 'waiting' && !busy.includes(environment),
      );
      const known = waiting ? [...active, waiting] : active;
      const described = await Promise.all(known.map((one) => describe(services, component, one)));
      return [
        ...described.slice(0, active.length),
        ...outside.found,
        ...described.slice(active.length),
      ];
    }),
  );
  return ongoing.flat();
}

const byEnvironment = (one: Operation, other: Operation) =>
  Number(one.environment === 'pre') - Number(other.environment === 'pre');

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
    queued: isQueued(component, operation),
    version: version ?? (await alignedVersion(services, operation)),
    commit,
    number: numbered?.number ?? null,
    stages: stages.map((stage) => ({ id: stage.id, status: stage.status })),
    startedAt: operation.createdAt,
    usual: status === 'running' ? await usualDuration(services, operation) : null,
  };
}

/** GitHub has it, but nothing has started because it waits for its turn. */
const isQueued = ({ target }: Component, { status, stages }: Operation) =>
  status === 'running' &&
  (target === 'server' || target === 'mobile') &&
  stages.every((stage) => stage.status === 'waiting');

/** What reaches PRE with a version is a commit of its own, without a tag. */
async function alignedVersion(
  { database }: Services,
  { userId, environment, method, targetId }: Operation,
) {
  if (environment !== 'pre' || method !== 'tag' || !targetId) return null;
  const [found] = await database
    .select({ tag: versions.tag })
    .from(versions)
    .where(and(eq(versions.userId, userId), eq(versions.id, targetId)));
  return found?.tag ?? null;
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
async function findOutside(services: Services, known: ComponentTree, own: Operation[]) {
  const outsideOf = ({ environments }: ComponentTree) =>
    environments.filter(
      ({ name, lastStatus }) =>
        lastStatus === 'running' && !own.some(({ environment }) => environment === name),
    );
  if (outsideOf(known).length === 0) return { found: [], isUnknown: false };
  const component = isFresh(services, known) ? known : await lookAgain(services, known);
  const running = outsideOf(component);
  const answered = running.filter(({ checkFailure }) => !checkFailure);
  const found = await Promise.all(
    answered.map(({ name }) => describeOutside(services, component, name)),
  );
  return {
    found: found.flatMap((one) => one ?? []),
    isUnknown: answered.length < running.length,
  };
}

async function describeOutside(
  services: Services,
  component: ComponentTree,
  environment: EnvironmentName,
) {
  const [deployment] = await services.database
    .select()
    .from(deployments)
    .where(
      and(
        eq(deployments.userId, component.userId),
        eq(deployments.componentId, component.id),
        eq(deployments.environment, environment),
        eq(deployments.status, 'running'),
      ),
    )
    .orderBy(desc(deployments.createdAt))
    .limit(1);
  if (!deployment) return undefined;
  const { version, commit, createdAt } = deployment;
  const { next } = await readNumbers(services, component, environment);
  return {
    componentId: component.id,
    id: null,
    environment,
    kind: 'deploy' as const,
    status: 'running' as const,
    queued: false,
    version,
    commit,
    number: next,
    stages: [],
    startedAt: createdAt,
    usual: null,
  };
}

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
