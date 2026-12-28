import { z } from 'zod';
import { releaseNotes } from '../domain/release-notes';
import type { StageStatus } from '../domain/stages';
import { read } from '../providers/request';
import { repositoryRequest } from './github';

export const ciRun = z.object({
  id: z.number(),
  name: z.string().nullish(),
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
export type CiRun = z.infer<typeof ciRun>;

const runPage = z.object({ workflow_runs: z.array(ciRun) });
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
type Job = z.infer<typeof jobPage>['jobs'][number];

export type RunStatus = 'queued' | 'running' | 'passed' | 'failed' | 'cancelled';
export type CiJob = {
  name: string;
  status: StageStatus;
  startedAt: string | null;
  finishedAt: string | null;
};

export const readRuns = async (token: string, repository: string, path: string) =>
  (await read(await repositoryRequest(token, repository, path), runPage)).workflow_runs;

export const readJobs = async (token: string, repository: string, id: number) =>
  (
    await read(
      await repositoryRequest(token, repository, `/actions/runs/${id}/jobs?per_page=100`),
      jobPage,
    )
  ).jobs;

export const workflowOf = ({ path }: Pick<CiRun, 'path'>) =>
  path.split('@')[0]?.split('/').at(-1) ?? '';

export const isOver = ({ status }: Pick<CiRun, 'status'>) => status === 'completed';

export const retryKind = ({ conclusion }: Pick<CiRun, 'conclusion'>) =>
  conclusion === 'failure' ? 'rerun-failed-jobs' : 'rerun';

export function describeRun(found: CiRun) {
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
    finishedAt: isOver(found) ? found.updated_at : null,
    url: found.html_url,
  };
}

type Outcome = { status: string | null; conclusion: string | null };

export function statusOf({ status, conclusion }: Outcome): RunStatus {
  if (status === 'in_progress') return 'running';
  if (status !== 'completed') return 'queued';
  if (conclusion === 'success' || conclusion === 'neutral' || conclusion === 'skipped') {
    return 'passed';
  }
  return conclusion === 'cancelled' ? 'cancelled' : 'failed';
}

export const stageOf = (status: RunStatus) =>
  (
    ({
      queued: 'waiting',
      running: 'running',
      passed: 'succeeded',
      failed: 'failed',
      cancelled: 'skipped',
    }) as const satisfies Record<RunStatus, StageStatus>
  )[status];

export const describeJob = (
  job: Pick<Job, 'name' | 'started_at' | 'completed_at'> & Outcome,
): CiJob => ({
  name: job.name,
  status: job.conclusion === 'skipped' ? 'skipped' : stageOf(statusOf(job)),
  startedAt: job.started_at ?? null,
  finishedAt: job.completed_at ?? null,
});

/** How many seconds several runs took, in all and job by job. */
export function usualOf(pages: Job[][]) {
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

export const secondsBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 1000);

export const median = (values: number[]) =>
  values.toSorted((one, other) => one - other)[Math.floor(values.length / 2)] ?? null;
