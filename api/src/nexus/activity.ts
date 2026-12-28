import { isNewer } from '../domain/nexus-versions';
import {
  describeRun,
  isOver,
  median,
  readJobs,
  readRuns,
  secondsBetween,
  statusOf,
} from '../operations/ci-runs';
import type { Services } from '../services';
import { BRANCH, isOfficial, OFFICIAL_REPOSITORY, requireAccess } from './access';
import { CI_RUNS } from './ci';
import { type Deployments, listDeployments, readDeployment } from './runs';
import { replacedBy } from './status';

const SAMPLES = 3;

/** What keeps Nexus busy, whoever started it and wherever they did. */
export async function describeActivity(services: Services) {
  const access = await requireAccess(services, { actions: 'read' });
  const [deployment, ci] = await Promise.all([
    describeRunning(services, access),
    isOfficial(services) ? describeLastCi(access.token) : null,
  ]);
  return { deployment, ci };
}

async function describeRunning(
  { release }: Services,
  access: Awaited<ReturnType<typeof requireAccess>>,
) {
  const deployments = await listDeployments(access);
  const found = deployments.find(({ outcome }) => outcome === 'running');
  if (!found) return null;
  const { id, version, status, phases, startedAt } = await readDeployment(access, found.id);
  if (status !== 'running') return null;
  const from = replacedBy(id, deployments) ?? release.version;
  return {
    id,
    version,
    returning: !!version && isNewer(from, version),
    phases,
    startedAt,
    usual: usualDuration(deployments),
  };
}

async function describeLastCi(token: string) {
  const [last] = await readRuns(
    token,
    OFFICIAL_REPOSITORY,
    `${CI_RUNS}?branch=${BRANCH}&event=push&per_page=1`,
  );
  if (!last) return null;
  const { commit, status, startedAt, finishedAt } = describeRun(last);
  const jobs = status === 'failed' ? await readJobs(token, OFFICIAL_REPOSITORY, last.id) : [];
  const failed = jobs.filter((job) => isOver(job) && statusOf(job) === 'failed');
  return { commit, status, startedAt, finishedAt, failed: failed.map(({ name }) => name) };
}

const usualDuration = (deployments: Deployments) =>
  median(
    deployments
      .filter(({ outcome }) => outcome === 'succeeded')
      .slice(0, SAMPLES)
      .map(({ startedAt, finishedAt }) => secondsBetween(startedAt, finishedAt)),
  );
