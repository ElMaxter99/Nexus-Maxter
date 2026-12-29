import { and, eq } from 'drizzle-orm';
import { missingToDeploy } from '../configuration/configuration';
import { repositoryToken } from '../connections/access';
import { deployments, type operationKinds, type operationMethods, operations } from '../db/schema';
import type { ReleaseNotes } from '../domain/release-notes';
import { listVersions } from '../domain/versions';
import { Problem } from '../http/problem';
import type { Services } from '../services';
import { type Check, type CheckName, passedIf, readToken, unknownState } from './checks';
import { type EnvironmentName, getEnvironment, listReleases } from './components';
import type { Component, Environment } from './drivers/driver';
import { renderPlan } from './drivers/render';
import {
  type ChecksState,
  changesBetween,
  commitChecks,
  resolveCommit,
  resolveTag,
  runnersState,
} from './github';
import { readNumbers, showsNumber } from './numbers';
import { type Publication, planPublication } from './publication';

export type PlanRequest = {
  environment: EnvironmentName;
  ref?: string | undefined;
  returnTo?: string | undefined;
  rebuild?: boolean | undefined;
};

export type Plan = {
  kind: (typeof operationKinds)[number];
  method: (typeof operationMethods)[number];
  component: Component;
  environment: Environment;
  hasPro: boolean;
  candidate: {
    commit: string;
    version: string | null;
    number: number | null;
    title: string;
    targetId: string | null;
  };
  checks: Check[];
  ready: boolean;
  publication: Publication | null;
};

export async function preparePlan(
  services: Services,
  userId: string,
  componentId: string,
  request: PlanRequest,
): Promise<Plan> {
  const found = await getEnvironment(services, userId, componentId, request.environment);
  const { component, environment, environments } = found;
  requireSupport(component, environment, request);
  if (component.target === 'npm') {
    const { candidate, checks, publication } = await planPublication(
      services,
      component,
      environment.deployedVersion,
      request.ref,
    );
    return {
      kind: 'deploy',
      method: 'workflow',
      component,
      environment,
      hasPro: true,
      candidate,
      checks,
      ready: isReady(checks),
      publication,
    };
  }
  const chosen = request.returnTo
    ? await chooseRelease(services, component, environment, request.returnTo, request.rebuild)
    : await chooseCommit(services, component, environment, request.ref);
  const checks = await runChecks(services, component, environments, environment, chosen);
  return {
    ...chosen,
    component,
    environment,
    hasPro: environments.some(({ name }) => name === 'pro'),
    checks,
    ready: isReady(checks),
    publication: null,
  };
}

const isReady = (checks: Check[]) =>
  checks.every(({ status, blocking }) => !blocking || status === 'passed');

function requireSupport(component: Component, environment: Environment, request: PlanRequest) {
  const { target } = component;
  if ((target === 'npm' || target === 'mobile') && request.returnTo) {
    throw new Problem('notSupported', { reason: 'target' });
  }
  if (target === 'render' && environment.name === 'pre') {
    throw new Problem('notSupported', { reason: 'environment' });
  }
  if (target === 'vercel' && environment.name === 'pre' && request.returnTo) {
    throw new Problem('notSupported', { reason: 'environment' });
  }
  const byWorkflow = target === 'server' || target === 'mobile';
  if (byWorkflow && !(environment.workflow && environment.workflowInput)) {
    throw new Problem('notSupported', { reason: 'workflow' });
  }
}

type Choice = Pick<Plan, 'kind' | 'method' | 'candidate'>;

async function chooseCommit(
  services: Services,
  component: Component,
  environment: Environment,
  requested: string | undefined,
): Promise<Choice> {
  const ref =
    requested ??
    environment.availableVersion ??
    environment.availableCommit ??
    environment.branch ??
    undefined;
  if (!ref) throw new Problem('notFound');
  const token = await readToken(services, component);
  const [tagged, found] = await Promise.all([
    resolveTag(token, component.repository, ref),
    resolveCommit(token, component.repository, ref),
  ]);
  const commit = tagged ?? found;
  if (!commit) throw new Problem('notFound');
  const { next } = await readNumbers(services, component, environment.name);
  const candidate = {
    commit: commit.sha,
    version: tagged ? ref : null,
    number: next,
    title: commit.title,
    targetId: null,
  };
  if (component.target === 'server' || component.target === 'mobile') {
    return { kind: 'deploy', method: 'workflow', candidate };
  }
  const preview =
    component.target === 'vercel' && environment.name === 'pro'
      ? await findPreview(services, component, commit.sha)
      : undefined;
  return preview
    ? { kind: 'deploy', method: 'promote', candidate: { ...candidate, targetId: preview } }
    : { kind: 'deploy', method: 'build', candidate };
}

async function findPreview({ database }: Services, component: Component, commit: string) {
  const [preview] = await database
    .select({ id: deployments.externalId })
    .from(deployments)
    .where(
      and(
        eq(deployments.userId, component.userId),
        eq(deployments.componentId, component.id),
        eq(deployments.environment, 'pre'),
        eq(deployments.commit, commit),
        eq(deployments.status, 'succeeded'),
      ),
    )
    .limit(1);
  return preview?.id;
}

async function chooseRelease(
  services: Services,
  component: Component,
  environment: Environment,
  externalId: string,
  rebuild = false,
): Promise<Choice> {
  const releases = await listReleases(services, environment);
  const renderFree =
    component.target === 'render' && (await renderPlan({ services, component })) === 'free';
  const versions = listVersions(
    component.target,
    releases,
    environment.deployedCommit,
    services.now(),
    { renderFree },
  );
  const version = versions.find((candidate) => candidate.externalId === externalId);
  if (!version) throw new Problem('notFound');
  if (version.active || !version.returnMethod) throw new Problem('alreadyDone');
  return {
    kind: 'rollback',
    method: rebuild && component.target === 'vercel' ? 'build' : version.returnMethod,
    candidate: {
      commit: version.commit,
      version: version.version,
      number: showsNumber(component, environment) ? version.number : null,
      title: version.title,
      targetId: version.externalId,
    },
  };
}

async function runChecks(
  services: Services,
  component: Component,
  environments: Environment[],
  environment: Environment,
  { kind, candidate }: Choice,
): Promise<Check[]> {
  const token = await readToken(services, component);
  const { repository, target } = component;
  const checks: Promise<Check>[] = [];
  const add = (name: CheckName, blocking: boolean, read: () => Promise<ChecksState>) =>
    checks.push(
      read().then((status) => ({ name, status, blocking: blocking && status !== 'none' })),
    );

  if (kind === 'deploy') {
    const workflows = environments.flatMap(({ workflow }) => workflow ?? []);
    add('ci', true, () =>
      commitChecks(token, repository, candidate.commit, workflows).catch(unknownState),
    );
  }
  if (target === 'server' || target === 'mobile') {
    add('version', true, () => versionState(token, component, environment, candidate));
  }
  const pre = environments.find(({ name }) => name === 'pre');
  if (kind === 'deploy' && environment.name === 'pro' && pre) {
    add('workedInPre', true, async () =>
      (await workedInPre(services, component.userId, component.id, candidate.commit))
        ? 'passed'
        : 'failed',
    );
  }
  if (target === 'server') {
    const state = await serverState(services, component);
    if (state !== 'none') add('server', state !== 'unknown', async () => state);
  }
  const [found, missing] = await Promise.all([
    Promise.all(checks),
    target === 'server' && kind === 'deploy'
      ? missingToDeploy(services, placeOf(component, environment), candidate.commit)
      : [],
  ]);
  if (missing.length === 0) return found;
  return [...found, { name: 'configuration', status: 'failed', blocking: true, missing }];
}

const placeOf = ({ userId, id }: Component, { name }: Environment) => ({
  userId,
  componentId: id,
  environment: name,
});

async function versionState(
  token: string,
  { repository }: Component,
  { workflowAccepts }: Environment,
  { commit, version }: Plan['candidate'],
): Promise<ChecksState> {
  if (workflowAccepts === 'tag') {
    if (!version) return 'failed';
    return resolveTag(token, repository, version).then(
      (tagged) => passedIf(tagged?.sha === commit),
      unknownState,
    );
  }
  return resolveCommit(token, repository, commit).then(passedIf, unknownState);
}

async function serverState(services: Services, component: Component): Promise<ChecksState> {
  try {
    const token = await repositoryToken(services, component.userId, component.repository, {
      administration: 'read',
    });
    const state = await runnersState(token, component.repository);
    return state === 'none' ? 'none' : passedIf(state === 'online');
  } catch (error) {
    return unknownState(error);
  }
}

export async function workedInPre(
  { database }: Services,
  userId: string,
  componentId: string,
  commit: string,
): Promise<boolean> {
  const [read, launched] = await Promise.all([
    database
      .select({ id: deployments.externalId })
      .from(deployments)
      .where(
        and(
          eq(deployments.userId, userId),
          eq(deployments.componentId, componentId),
          eq(deployments.environment, 'pre'),
          eq(deployments.commit, commit),
          eq(deployments.status, 'succeeded'),
        ),
      )
      .limit(1),
    database
      .select({ id: operations.id })
      .from(operations)
      .where(
        and(
          eq(operations.userId, userId),
          eq(operations.componentId, componentId),
          eq(operations.environment, 'pre'),
          eq(operations.commit, commit),
          eq(operations.status, 'succeeded'),
        ),
      )
      .limit(1),
  ]);
  return read.length + launched.length > 0;
}

export async function planChanges(
  services: Services,
  { kind, component, environment, candidate }: Plan,
): Promise<{ direction: 'added' | 'removed'; notes: ReleaseNotes } | null> {
  const { deployedCommit } = environment;
  if (!deployedCommit || deployedCommit === candidate.commit) return null;
  const token = await readToken(services, component);
  const removed = kind === 'rollback';
  const [base, head] = removed
    ? [candidate.commit, deployedCommit]
    : [deployedCommit, candidate.commit];
  return {
    direction: removed ? 'removed' : 'added',
    notes: await changesBetween(token, component.repository, base, head),
  };
}
