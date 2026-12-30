import { and, eq } from 'drizzle-orm';
import { labelOf } from '../alerts/describe';
import { recordActivity } from '../audit/activity';
import { recordDeployment } from '../audit/deployments';
import type { Device } from '../auth/sessions';
import { operations } from '../db/schema';
import { Problem } from '../http/problem';
import { readToken } from '../operations/checks';
import { readJobs, readRuns, secondsBetween, statusOf } from '../operations/ci-runs';
import { getEnvironment } from '../operations/components';
import type { Component, Environment } from '../operations/drivers/driver';
import { type ChecksState, commitChecks, latestRuns } from '../operations/github';
import { startDeployment } from '../operations/operations';
import { branchHead } from '../providers/github';
import { listRecentBranches, mergeInto, readDivergence } from '../providers/github-merges';
import { readFile } from '../providers/github-versions';
import type { Services } from '../services';
import { WORKFLOWS_DIRECTORY } from '../templates/workflow';
import { versionToken } from '../versions/rehearsal';
import { startsWithBranch } from '../versions/tag-workflows';
import { rehearseMerge } from './rehearsal';

type Tips = { branch: string; head: string; base: string };
type Place = { component: Component; environment: Environment; into: string; deploying: string[] };

async function getPlace(services: Services, userId: string, componentId: string): Promise<Place> {
  const found = await getEnvironment(services, userId, componentId, 'pre');
  const { component, environment, environments } = found;
  if (component.target !== 'server' && component.target !== 'mobile') {
    throw new Problem('notSupported', { reason: 'target' });
  }
  if (!environment.branch) throw new Problem('notSupported', { reason: 'branch' });
  const deploying = environments.flatMap(({ workflow }) => workflow ?? []);
  return { component, environment, into: environment.branch, deploying };
}

export async function listMergeable(services: Services, userId: string, componentId: string) {
  const { component, into } = await getPlace(services, userId, componentId);
  const token = await readToken(services, component);
  const branches = await listRecentBranches(token, component.repository);
  return {
    into,
    branches: branches.filter(({ name }) => name !== into && !name.startsWith('nexus/')),
  };
}

export async function compareBranch(
  services: Services,
  userId: string,
  componentId: string,
  branch: string,
) {
  const { component, into } = await getPlace(services, userId, componentId);
  const { repository } = component;
  const token = await readToken(services, component);
  const [head, base] = await Promise.all([
    branchHead(token, repository, branch),
    branchHead(token, repository, into),
  ]);
  if (!head || !base) throw new Problem('notSupported', { reason: 'branch' });
  const { count, commits } = await readDivergence(token, repository, base, head);
  return { into, head, base, count, commits };
}

export async function rehearse(
  services: Services,
  userId: string,
  componentId: string,
  tips: Pick<Tips, 'head' | 'base'>,
) {
  const { component } = await getPlace(services, userId, componentId);
  return rehearseMerge(await readToken(services, component), component.repository, tips);
}

export type BranchCi = {
  status: ChecksState;
  jobs: number;
  failedJobs: number;
  seconds: number | null;
};

export async function checkMerge(
  services: Services,
  userId: string,
  componentId: string,
  head: string,
) {
  const { component, deploying } = await getPlace(services, userId, componentId);
  const token = await readToken(services, component);
  const [ci, [running]] = await Promise.all([
    readCi(token, component.repository, head, deploying),
    services.database
      .select({ version: operations.version, commit: operations.commit })
      .from(operations)
      .where(
        and(
          eq(operations.userId, userId),
          eq(operations.componentId, componentId),
          eq(operations.environment, 'pre'),
          eq(operations.status, 'running'),
        ),
      ),
  ]);
  return { ci, deploying: running ?? null };
}

async function readCi(
  token: string,
  repository: string,
  commit: string,
  deploying: string[],
): Promise<BranchCi> {
  const unknown: BranchCi = { status: 'unknown', jobs: 0, failedJobs: 0, seconds: null };
  try {
    const [status, found] = await Promise.all([
      commitChecks(token, repository, commit, deploying),
      readRuns(token, repository, `/actions/runs?head_sha=${commit}&per_page=100`),
    ]);
    const runs = latestRuns(found, deploying);
    const jobs =
      status === 'failed'
        ? (await Promise.all(runs.map(({ id }) => readJobs(token, repository, id)))).flat()
        : [];
    const starts = runs.map((run) => run.run_started_at).sort();
    const ends = runs.map((run) => run.updated_at).sort();
    const [first, last] = [starts[0], ends.at(-1)];
    return {
      status,
      jobs: jobs.length,
      failedJobs: jobs.filter((job) => statusOf(job) === 'failed').length,
      seconds: status === 'passed' && first && last ? secondsBetween(first, last) : null,
    };
  } catch (error) {
    if (error instanceof Problem) return unknown;
    throw error;
  }
}

export type MergeOutcome =
  | { status: 'merged'; commit: string; operationId: string | null; isQueued: boolean }
  | { status: 'moved'; branch: string }
  | { status: 'current' | 'conflict' | 'protected' };

/** Merges what was rehearsed and nothing else: if either branch has moved, it is left alone. */
export async function mergeBranch(
  services: Services,
  userId: string,
  componentId: string,
  { branch, head, base }: Tips,
  device: Device,
): Promise<MergeOutcome> {
  const place = await getPlace(services, userId, componentId);
  const { component, into } = place;
  const { repository } = component;
  const token = await versionToken(services, component);
  const [currentHead, currentBase] = await Promise.all([
    branchHead(token, repository, branch),
    branchHead(token, repository, into),
  ]);
  if (currentBase !== base) return { status: 'moved', branch: into };
  if (currentHead !== head) return { status: 'moved', branch };

  const message = `Mezclar ${branch} en ${into}`;
  const merged = await mergeInto(token, repository, { into, head, message });
  if (merged.status !== 'merged') return merged;
  const { commit } = merged;
  await recordActivity(
    services,
    { userId, ...device },
    {
      action: 'deployment',
      summary: `Mezclar ${branch} en ${into} de ${await labelOf(services, component)}`,
    },
  ).catch(console.error);
  const followed = await deployMerged(
    services,
    place,
    token,
    { commit, title: message },
    device,
  ).catch((error) => {
    console.error(error);
    return { operationId: null, isQueued: false };
  });
  return { status: 'merged', commit, ...followed };
}

async function deployMerged(
  services: Services,
  { component, environment, into }: Place,
  token: string,
  { commit, title }: { commit: string; title: string },
  device: Device,
) {
  const { userId, id: componentId, repository } = component;
  const { workflow } = environment;
  if (!workflow) return { operationId: null, isQueued: false };
  const content = await readFile(token, repository, `${WORKFLOWS_DIRECTORY}/${workflow}`, commit);
  if (content === null || startsWithBranch(content, into)) {
    const [operation] = await services.database
      .insert(operations)
      .values({
        userId,
        id: crypto.randomUUID(),
        componentId,
        environment: 'pre',
        kind: 'deploy',
        method: 'tag',
        trigger: 'manual',
        commit,
        title,
        replacedCommit: environment.deployedCommit,
        replacedVersion: environment.deployedVersion,
        stages: [],
        status: 'running',
        createdAt: services.now(),
      })
      .onConflictDoNothing()
      .returning();
    if (!operation) return { operationId: null, isQueued: true };
    await recordDeployment({ services, component, environment, operation }, device).catch(
      console.error,
    );
    return { operationId: operation.id, isQueued: false };
  }
  const { operationId } = await startDeployment(services, {
    userId,
    componentId,
    environment: 'pre',
    ref: commit,
    device,
    // The CI of the branch was already shown before merging, and the new commit has none yet.
    review: async ({ checks }) =>
      checks.every(
        ({ name, status, blocking }) => name === 'ci' || !blocking || status === 'passed',
      ),
  });
  return { operationId, isQueued: false };
}
