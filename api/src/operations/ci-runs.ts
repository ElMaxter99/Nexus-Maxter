import { z } from 'zod';
import { releaseNotes } from '../domain/release-notes';
import type { StageStatus } from '../domain/stages';
import { Problem } from '../http/problem';
import { read, rejection } from '../providers/request';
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
const timed = z.object({
  name: z.string(),
  status: z.string(),
  conclusion: z.string().nullable(),
  started_at: z.string().nullish(),
  completed_at: z.string().nullish(),
});
const ciJob = timed.extend({
  id: z.number(),
  run_id: z.number(),
  steps: z.array(timed).nullish(),
});
const jobPage = z.object({ jobs: z.array(ciJob) });
type Timed = z.infer<typeof timed>;
type Job = z.infer<typeof ciJob>;

export type RunStatus = 'queued' | 'running' | 'passed' | 'failed' | 'cancelled';
type CiStep = {
  name: string;
  status: StageStatus;
  /** Skipped because somebody or GitHub stopped it, and not because it was not needed. */
  isCut: boolean;
  startedAt: string | null;
  finishedAt: string | null;
};
export type CiJob = CiStep & {
  id: string | null;
  /** Only once its run is over, because GitHub does not repeat a job before. */
  isRetryable: boolean;
  steps: CiStep[];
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

export async function readJob(token: string, repository: string, id: string) {
  if (!/^\d{1,20}$/.test(id)) throw new Problem('notFound');
  const response = await repositoryRequest(token, repository, `/actions/jobs/${id}`);
  if (response.status === 404) throw new Problem('notFound');
  return read(response, ciJob);
}

export async function retryJob(token: string, repository: string, job: Job) {
  if (!needsRetry(job)) throw new Problem('alreadyDone');
  const path = `/actions/jobs/${job.id}/rerun`;
  const response = await repositoryRequest(token, repository, path, {});
  if (!response.ok) throw rejection(response);
}

/** What did not pass includes what was cut. */
export const retryActions = { all: 'rerun', unfinished: 'rerun-failed-jobs' } as const;
export type RetryScope = keyof typeof retryActions;
export const retryRequest = z.object({ scope: z.enum(['all', 'unfinished']).default('all') });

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

export const needsRetry = (outcome: Outcome) => ['failed', 'cancelled'].includes(statusOf(outcome));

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

export const describeStep = (
  step: Pick<Timed, 'name' | 'started_at' | 'completed_at'> & Outcome,
): CiStep => ({
  name: step.name,
  status: step.conclusion === 'skipped' ? 'skipped' : stageOf(statusOf(step)),
  isCut: statusOf(step) === 'cancelled',
  startedAt: step.started_at ?? null,
  finishedAt: step.completed_at ?? null,
});

export const describeJob = (job: Job, canRetry: boolean): CiJob => ({
  ...describeStep(job),
  id: String(job.id),
  isRetryable: canRetry && needsRetry(job),
  steps: (job.steps ?? []).map(describeStep),
});

/** How many seconds several runs took, in all, job by job and step by step. */
export function usualOf(pages: Job[][]) {
  const totals = pages.map((page) => Math.max(0, ...page.flatMap(secondsOf)));
  return {
    total: median(totals.filter(Boolean)),
    jobs: usualByName(pages.flat()),
    steps: Object.fromEntries(
      [...groupByName(pages.flat())].map(([name, same]) => [
        name,
        usualByName(same.flatMap(({ steps }) => steps ?? [])),
      ]),
    ),
  };
}

function usualByName(parts: Timed[]) {
  return Object.fromEntries(
    [...groupByName(parts)].flatMap(([name, same]) => {
      const seconds = median(same.flatMap(secondsOf));
      return seconds === null ? [] : [[name, seconds]];
    }),
  );
}

function groupByName<Part extends Timed>(parts: Part[]) {
  const groups = new Map<string, Part[]>();
  for (const part of parts) groups.set(part.name, [...(groups.get(part.name) ?? []), part]);
  return groups;
}

const secondsOf = ({ started_at, completed_at }: Timed) =>
  started_at && completed_at ? [secondsBetween(started_at, completed_at)] : [];

export const secondsBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 1000);

export const median = (values: number[]) =>
  values.toSorted((one, other) => one - other)[Math.floor(values.length / 2)] ?? null;
