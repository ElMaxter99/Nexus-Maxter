import { z } from 'zod';
import { Problem } from '../http/problem';
import {
  ciRun,
  describeJob,
  describeRun,
  isOver,
  type RetryScope,
  readJob,
  readJobs,
  readRuns,
  retryActions,
  retryJob,
  usualOf,
  workflowOf,
} from '../operations/ci-runs';
import { type ChecksState, repositoryRequest } from '../operations/github';
import { read, rejection } from '../providers/request';
import type { Services } from '../services';
import { BRANCH, isOfficial, OFFICIAL_REPOSITORY, requireAccess } from './access';

const WORKFLOW = 'ci.yml';
export const CI_RUNS = `/actions/workflows/${WORKFLOW}/runs`;
const RECENT = 30;
const SAMPLES = 3;

const ofCommit = (commit: string) =>
  `${CI_RUNS}?head_sha=${commit}&branch=${BRANCH}&event=push&per_page=1`;

export async function checkCi(token: string, commit: string): Promise<ChecksState> {
  const { workflow_runs } = await read(
    await repositoryRequest(token, OFFICIAL_REPOSITORY, ofCommit(commit)),
    z.object({
      workflow_runs: z.array(
        z.object({ status: z.string().nullable(), conclusion: z.string().nullable() }),
      ),
    }),
  );
  const [found] = workflow_runs;
  if (found?.status !== 'completed') return 'running';
  return found.conclusion === 'success' ? 'passed' : 'failed';
}

/** The CI that the next version waits for, and the ones that have nothing to do with it. */
export async function describeCi(services: Services, commit: string) {
  const token = await officialToken(services, 'read');
  const [own, recent] = await Promise.all([
    readRuns(token, OFFICIAL_REPOSITORY, ofCommit(commit)),
    readRuns(token, OFFICIAL_REPOSITORY, `${CI_RUNS}?per_page=${RECENT}`),
  ]);
  const [current] = own;
  return {
    current: current
      ? {
          ...describeRun(current),
          isCuttable: true,
          jobs: (await readJobs(token, OFFICIAL_REPOSITORY, current.id)).map((job) =>
            describeJob(job, isOver(current)),
          ),
        }
      : null,
    others: recent.filter((found) => found.id !== current?.id && !isOver(found)).map(describeRun),
  };
}

/** How many seconds the last ones in green took, in all and job by job. */
export async function usualDurations(services: Services) {
  const token = await officialToken(services, 'read');
  const runs = await readRuns(
    token,
    OFFICIAL_REPOSITORY,
    `${CI_RUNS}?branch=${BRANCH}&event=push&status=success&per_page=${SAMPLES}`,
  );
  return usualOf(await Promise.all(runs.map(({ id }) => readJobs(token, OFFICIAL_REPOSITORY, id))));
}

export async function cancelCi(services: Services, id: string) {
  const { token, found } = await findRun(services, id);
  if (isOver(found)) throw new Problem('alreadyDone');
  const response = await repositoryRequest(
    token,
    OFFICIAL_REPOSITORY,
    `/actions/runs/${id}/cancel`,
    {},
  );
  if (response.status === 409) throw new Problem('alreadyDone');
  if (!response.ok) throw rejection(response);
  return describeRun(found).title;
}

export async function retryCi(services: Services, id: string, scope: RetryScope) {
  const { token, found } = await findRun(services, id);
  if (!isOver(found)) throw new Problem('alreadyDone');
  const response = await repositoryRequest(
    token,
    OFFICIAL_REPOSITORY,
    `/actions/runs/${id}/${retryActions[scope]}`,
    {},
  );
  if (!response.ok) throw rejection(response);
  return describeRun(found).title;
}

export async function retryCiJob(services: Services, id: string, jobId: string) {
  const { token, found } = await findRun(services, id);
  if (!isOver(found)) throw new Problem('alreadyDone');
  const job = await readJob(token, OFFICIAL_REPOSITORY, jobId);
  if (job.run_id !== found.id) throw new Problem('notFound');
  await retryJob(token, OFFICIAL_REPOSITORY, job);
  return { title: describeRun(found).title, job: job.name };
}

async function findRun(services: Services, id: string) {
  if (!/^\d{1,20}$/.test(id)) throw new Problem('notFound');
  const token = await officialToken(services, 'write');
  const response = await repositoryRequest(token, OFFICIAL_REPOSITORY, `/actions/runs/${id}`);
  if (response.status === 404) throw new Problem('notFound');
  const found = await read(response, ciRun);
  if (workflowOf(found) !== WORKFLOW) throw new Problem('notFound');
  return { token, found };
}

async function officialToken(services: Services, actions: 'read' | 'write') {
  if (!isOfficial(services)) throw new Problem('notSupported');
  return (await requireAccess(services, { actions })).token;
}
