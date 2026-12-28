import { z } from 'zod';
import { releaseNotes } from '../domain/release-notes';
import type { StageStatus } from '../domain/stages';
import { Problem } from '../http/problem';
import type { ChecksState } from '../operations/github';
import { request } from '../providers/github';
import { read, rejection } from '../providers/request';
import type { Services } from '../services';
import { BRANCH, isOfficial, OFFICIAL_REPOSITORY, requireAccess } from './access';

const WORKFLOW = 'ci.yml';
const ACTIONS = `/repos/${OFFICIAL_REPOSITORY}/actions`;
const RUNS = `${ACTIONS}/workflows/${WORKFLOW}/runs`;
const RECENT = 30;
const SAMPLES = 3;

const run = z.object({
  id: z.number(),
  path: z.string(),
  event: z.string(),
  display_title: z.string(),
  head_branch: z.string().nullable(),
  head_sha: z.string(),
  head_commit: z.object({ message: z.string() }).nullish(),
  status: z.string().nullable(),
  conclusion: z.string().nullable(),
  run_started_at: z.string(),
  updated_at: z.string(),
  html_url: z.string(),
});
type Run = z.infer<typeof run>;
const runPage = z.object({ workflow_runs: z.array(run) });

const jobPage = z.object({
  jobs: z.array(
    z.object({
      name: z.string(),
      status: z.string(),
      conclusion: z.string().nullable(),
      started_at: z.string().nullish(),
      completed_at: z.string().nullish(),
    }),
  ),
});

const ofCommit = (commit: string) =>
  `${RUNS}?head_sha=${commit}&branch=${BRANCH}&event=push&per_page=1`;

export async function checkCi(token: string, commit: string): Promise<ChecksState> {
  const { workflow_runs } = await read(
    await request(token, 'GET', ofCommit(commit)),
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
    readRuns(token, ofCommit(commit)),
    readRuns(token, `${RUNS}?per_page=${RECENT}`),
  ]);
  const [current] = own;
  return {
    current: current
      ? { ...describe(current), jobs: (await readJobs(token, current.id)).map(describeJob) }
      : null,
    others: recent
      .filter(({ id, status }) => id !== current?.id && status !== 'completed')
      .map(describe),
  };
}

/** How many seconds the last ones in green took, in all and job by job. */
export async function usualDurations(services: Services) {
  const token = await officialToken(services, 'read');
  const runs = await readRuns(
    token,
    `${RUNS}?branch=${BRANCH}&event=push&status=success&per_page=${SAMPLES}`,
  );
  const pages = await Promise.all(runs.map(({ id }) => readJobs(token, id)));
  const jobs = new Map<string, number[]>();
  const totals = pages.map((page) => {
    const times = page.flatMap(({ name, started_at, completed_at }) => {
      if (!started_at || !completed_at) return [];
      const seconds = secondsBetween(started_at, completed_at);
      jobs.set(name, [...(jobs.get(name) ?? []), seconds]);
      return [seconds];
    });
    return Math.max(0, ...times);
  });
  return {
    total: median(totals.filter(Boolean)),
    jobs: Object.fromEntries([...jobs].map(([name, times]) => [name, median(times)])),
  };
}

export async function cancelCi(services: Services, id: string) {
  const { token, found } = await findRun(services, id);
  if (found.status === 'completed') throw new Problem('alreadyDone');
  const response = await request(token, 'POST', `${ACTIONS}/runs/${id}/cancel`);
  if (response.status === 409) throw new Problem('alreadyDone');
  if (!response.ok) throw rejection(response);
  return describe(found).title;
}

export async function retryCi(services: Services, id: string) {
  const { token, found } = await findRun(services, id);
  if (found.status !== 'completed') throw new Problem('alreadyDone');
  const kind = found.conclusion === 'failure' ? 'rerun-failed-jobs' : 'rerun';
  const response = await request(token, 'POST', `${ACTIONS}/runs/${id}/${kind}`);
  if (!response.ok) throw rejection(response);
  return describe(found).title;
}

async function findRun(services: Services, id: string) {
  if (!/^\d{1,20}$/.test(id)) throw new Problem('notFound');
  const token = await officialToken(services, 'write');
  const response = await request(token, 'GET', `${ACTIONS}/runs/${id}`);
  if (response.status === 404) throw new Problem('notFound');
  const found = await read(response, run);
  if (!found.path.split('@')[0]?.endsWith(`/${WORKFLOW}`)) throw new Problem('notFound');
  return { token, found };
}

async function officialToken(services: Services, actions: 'read' | 'write') {
  if (!isOfficial(services)) throw new Problem('notSupported');
  return (await requireAccess(services, { actions })).token;
}

const readRuns = async (token: string, path: string) =>
  (await read(await request(token, 'GET', path), runPage)).workflow_runs;

const readJobs = async (token: string, id: number) =>
  (await read(await request(token, 'GET', `${ACTIONS}/runs/${id}/jobs?per_page=30`), jobPage)).jobs;

function describe(found: Run) {
  const message = (found.event === 'push' && found.head_commit?.message) || found.display_title;
  const { features, fixes, others } = releaseNotes([{ sha: found.head_sha, message, parents: [] }]);
  const [note] = [...features, ...fixes, ...others];
  return {
    id: String(found.id),
    title: note?.title ?? found.display_title,
    branch: found.head_branch,
    commit: found.head_sha,
    status: statusOf(found),
    startedAt: found.run_started_at,
    finishedAt: found.status === 'completed' ? found.updated_at : null,
    url: found.html_url,
  };
}

function statusOf({ status, conclusion }: Pick<Run, 'status' | 'conclusion'>) {
  if (status === 'in_progress') return 'running';
  if (status !== 'completed') return 'queued';
  if (conclusion === 'success') return 'passed';
  return conclusion === 'cancelled' ? 'cancelled' : 'failed';
}

function describeJob(job: z.infer<typeof jobPage>['jobs'][number]) {
  const statuses = {
    queued: 'waiting',
    running: 'running',
    passed: 'succeeded',
    failed: 'failed',
    cancelled: 'skipped',
  } as const satisfies Record<string, StageStatus>;
  return {
    name: job.name,
    status: job.conclusion === 'skipped' ? 'skipped' : statuses[statusOf(job)],
    startedAt: job.started_at ?? null,
    finishedAt: job.completed_at ?? null,
  };
}

const secondsBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 1000);

const median = (values: number[]) =>
  values.sort((one, other) => one - other)[Math.floor(values.length / 2)] ?? null;
