import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { repositoryToken } from '../connections/access';
import { components, environments as environmentTable, versionSettings } from '../db/schema';
import { Problem } from '../http/problem';
import {
  type CiJob,
  type CiRun,
  describeJob,
  describeRun,
  describeStep,
  isOver,
  median,
  needsRetry,
  type RetryScope,
  type RunStatus,
  readJob,
  readJobs,
  readRuns,
  retryActions,
  retryJob,
  secondsBetween,
  stageOf,
  statusOf,
  usualOf,
  workflowOf,
} from '../operations/ci-runs';
import { latestRuns, repositoryRequest } from '../operations/github';
import type { Permissions } from '../providers/github';
import { read, rejection } from '../providers/request';
import type { Services } from '../services';
import { deployWorkflows } from './rehearsal';
import { findSettings, getVersioned } from './settings';

const PAGE_SIZE = 100;
const SAMPLES = 3;
/** Anything launched by hand or by a date may be a deployment. */
const CI_EVENTS = ['push', 'pull_request', 'pull_request_target', 'merge_group'];

const externalChecks = z.object({
  check_runs: z.array(
    z.object({
      name: z.string(),
      details_url: z.string().nullish(),
      app: z.object({ slug: z.string() }).nullable(),
      status: z.string().nullable(),
      conclusion: z.string().nullable(),
      started_at: z.string().nullish(),
      completed_at: z.string().nullish(),
    }),
  ),
});
const externalStatuses = z.object({
  statuses: z.array(
    z.object({
      context: z.string(),
      target_url: z.string().nullish(),
      state: z.string(),
      created_at: z.string(),
      updated_at: z.string(),
    }),
  ),
});

/** A job or, when there are several workflows, one of them with its jobs or a check of others with its page. */
type Part = CiJob & { jobs: CiJob[]; url: string | null };
type External = Part & { state: RunStatus };

/** The CI of a commit, with the jobs of its workflow or, when it has several, with the workflows. */
export async function describeProjectCi(
  services: Services,
  userId: string,
  componentId: string,
  commit: string,
) {
  const { token, repository, deploying, protectedWorkflows } = await openRepository(
    services,
    userId,
    componentId,
    { actions: 'read', checks: 'read', statuses: 'read' },
  );
  const [found, recent, external] = await Promise.all([
    readRuns(token, repository, ofCommit(commit)),
    readRuns(token, repository, `/actions/runs?per_page=${PAGE_SIZE}`),
    readExternal(token, repository, commit),
  ]);
  const runs = latestRuns(found, deploying);
  const [only] = runs;
  const jobsOf = async (run: CiRun) => {
    const canRetry = isOver(run) && isCi(run, protectedWorkflows);
    return (await readJobs(token, repository, run.id)).map((job) => describeJob(job, canRetry));
  };
  const parts: Part[] =
    only && runs.length === 1 && external.length === 0
      ? (await jobsOf(only)).map((job) => ({ ...job, jobs: [], url: null }))
      : [
          ...(await Promise.all(
            runs.map(async (run) =>
              describeWorkflow(run, statusOf(run) === 'passed' ? [] : await jobsOf(run)),
            ),
          )),
          ...external.map(({ state: _, ...part }) => part),
        ];
  const others = recent.filter(
    (run) => run.head_sha !== commit && !isOver(run) && isCi(run, protectedWorkflows),
  );
  const changes = new Map<string, CiRun[]>();
  for (const run of others) changes.set(run.head_sha, [...(changes.get(run.head_sha) ?? []), run]);
  return {
    current: joinParts(commit, repository, runs, external, parts, protectedWorkflows),
    others: [...changes].flatMap(([sha, group]) => {
      const [first] = group;
      return first ? [{ ...describeRun(first), id: sha, ...timesOf(group.map(describeRun)) }] : [];
    }),
  };
}

/** Only how the CI of a commit is and what failed, or null when it has none. */
export async function summarizeCi(
  token: string,
  repository: string,
  commit: string,
  deploying: string[],
) {
  const [found, external] = await Promise.all([
    readRuns(token, repository, ofCommit(commit)),
    readExternal(token, repository, commit),
  ]);
  const runs = latestRuns(found, deploying);
  const summary = joinParts(commit, repository, runs, external, [], []);
  if (!summary) return null;
  const { status, branch, startedAt, finishedAt } = summary;
  const [only] = runs;
  const parts =
    status !== 'failed'
      ? []
      : only && runs.length === 1 && external.length === 0
        ? (await readJobs(token, repository, only.id)).map((job) => describeJob(job, false))
        : [...runs.map((run) => describeWorkflow(run, [])), ...external];
  const failed = parts.filter((part) => part.status === 'failed').map(({ name }) => name);
  return { commit, status, branch, startedAt, finishedAt, failed };
}

/** How many seconds the last ones in green of the same workflows took. */
export async function usualProjectDurations(
  services: Services,
  userId: string,
  componentId: string,
  commit: string,
) {
  const { token, repository, deploying } = await openRepository(services, userId, componentId, {
    actions: 'read',
  });
  const runs = latestRuns(await readRuns(token, repository, ofCommit(commit)), deploying);
  const samples = await Promise.all(
    runs.map(async (run) => {
      const query = new URLSearchParams({
        event: run.event,
        status: 'success',
        per_page: String(SAMPLES),
        ...(run.event === 'push' && run.head_branch && { branch: run.head_branch }),
      });
      const workflow = encodeURIComponent(workflowOf(run));
      const path = `/actions/workflows/${workflow}/runs?${query}`;
      return { name: nameOf(run), green: await readRuns(token, repository, path) };
    }),
  );
  const [only] = samples;
  if (only && samples.length === 1) {
    return usualOf(await Promise.all(only.green.map(({ id }) => readJobs(token, repository, id))));
  }
  const usual = samples.flatMap(({ name, green }) => {
    const seconds = median(green.map((run) => secondsBetween(run.run_started_at, run.updated_at)));
    return seconds === null ? [] : [[name, seconds] as const];
  });
  return {
    total: usual.length > 0 ? Math.max(...usual.map(([, seconds]) => seconds)) : null,
    jobs: Object.fromEntries(usual),
    steps: {},
  };
}

export async function cancelProjectCi(
  services: Services,
  userId: string,
  componentId: string,
  commit: string,
) {
  const { component, token, repository, runs } = await openRuns(
    services,
    userId,
    componentId,
    commit,
  );
  const active = runs.filter((run) => !isOver(run));
  const accepted = await change(token, repository, active, () => 'cancel');
  return { component, title: accepted.title };
}

export async function retryProjectCi(
  services: Services,
  userId: string,
  componentId: string,
  commit: string,
  scope: RetryScope,
) {
  const { component, token, repository, runs } = await openRuns(
    services,
    userId,
    componentId,
    commit,
  );
  const over = runs.filter((run) => isOver(run) && (scope === 'all' || needsRetry(run)));
  const accepted = await change(token, repository, over, () => retryActions[scope]);
  return { component, title: accepted.title };
}

export async function retryProjectCiJob(
  services: Services,
  userId: string,
  componentId: string,
  commit: string,
  jobId: string,
) {
  const { component, token, repository, runs } = await openRuns(
    services,
    userId,
    componentId,
    commit,
  );
  const job = await readJob(token, repository, jobId);
  const found = runs.find(({ id }) => id === job.run_id);
  if (!found) throw new Problem('notFound');
  if (!isOver(found)) throw new Problem('alreadyDone');
  await retryJob(token, repository, job);
  return { component, title: describeRun(found).title, job: job.name };
}

async function change(
  token: string,
  repository: string,
  runs: CiRun[],
  actionOf: (run: CiRun) => string,
) {
  const [first] = runs;
  if (!first) throw new Problem('alreadyDone');
  const responses = await Promise.all(
    runs.map((run) =>
      repositoryRequest(token, repository, `/actions/runs/${run.id}/${actionOf(run)}`, {}),
    ),
  );
  const failed = responses.find(({ ok, status }) => !ok && status !== 409);
  if (failed) throw rejection(failed);
  if (responses.every(({ ok }) => !ok)) throw new Problem('alreadyDone');
  return describeRun(first);
}

async function openRuns(services: Services, userId: string, componentId: string, commit: string) {
  const opened = await openRepository(services, userId, componentId, { actions: 'write' });
  const found = await readRuns(opened.token, opened.repository, ofCommit(commit));
  const runs = latestRuns(found, opened.protectedWorkflows).filter((run) =>
    isCi(run, opened.protectedWorkflows),
  );
  return { ...opened, runs };
}

async function openRepository(
  services: Services,
  userId: string,
  componentId: string,
  permissions: Permissions,
) {
  const { component, environments } = await getVersioned(services, userId, componentId);
  const settings = await findSettings(services, userId, componentId);
  if (!settings) throw new Problem('notSupported', { reason: 'settings' });
  const { repository } = component;
  const [token, siblings] = await Promise.all([
    repositoryToken(services, userId, repository, permissions),
    listDeployWorkflows(services, userId, repository),
  ]);
  const deploying = deployWorkflows(environments, settings.workflow);
  return {
    component,
    repository,
    token,
    deploying,
    protectedWorkflows: [...deploying, ...siblings],
  };
}

/** Other components may share the repository, and cutting one of their deployments is not cutting a CI. */
async function listDeployWorkflows({ database }: Services, userId: string, repository: string) {
  const isHere = and(eq(components.userId, userId), eq(components.repository, repository));
  const [deploying, tagged] = await Promise.all([
    database
      .select({ workflow: environmentTable.workflow })
      .from(environmentTable)
      .innerJoin(
        components,
        and(
          eq(components.userId, environmentTable.userId),
          eq(components.id, environmentTable.componentId),
        ),
      )
      .where(isHere),
    database
      .select({ workflow: versionSettings.workflow })
      .from(versionSettings)
      .innerJoin(
        components,
        and(
          eq(components.userId, versionSettings.userId),
          eq(components.id, versionSettings.componentId),
        ),
      )
      .where(isHere),
  ]);
  return [...deploying, ...tagged].flatMap(({ workflow }) => workflow ?? []);
}

async function readExternal(
  token: string,
  repository: string,
  commit: string,
): Promise<External[]> {
  const [checks, status] = await Promise.all([
    repositoryRequest(
      token,
      repository,
      `/commits/${commit}/check-runs?per_page=${PAGE_SIZE}`,
    ).then((response) => read(response, externalChecks)),
    repositoryRequest(token, repository, `/commits/${commit}/status`).then((response) =>
      read(response, externalStatuses),
    ),
  ]);
  return [
    ...checks.check_runs
      .filter(({ app }) => app?.slug !== 'github-actions')
      .map((check) => ({
        ...describeStep(check),
        ...untouchable,
        url: check.details_url ?? null,
        state: statusOf(check),
      })),
    ...status.statuses.map(({ context, state, target_url, created_at, updated_at }) => {
      const found = state === 'success' ? 'passed' : state === 'pending' ? 'running' : 'failed';
      return {
        ...untouchable,
        name: context,
        status: stageOf(found),
        isCut: false,
        url: target_url ?? null,
        state: found,
        startedAt: created_at,
        finishedAt: found === 'running' ? null : updated_at,
      } as const;
    }),
  ];
}

const untouchable = { id: null, isRetryable: false, steps: [], jobs: [] };

function joinParts(
  commit: string,
  repository: string,
  runs: CiRun[],
  external: External[],
  jobs: Part[],
  protectedWorkflows: string[],
) {
  const [first] = runs;
  const parts = [
    ...runs.map(describeRun),
    ...external.map(({ state, startedAt, finishedAt }) => ({
      status: state,
      startedAt: startedAt ?? '',
      finishedAt,
    })),
  ];
  if (parts.length === 0) return null;
  const { title, branch } = first ? describeRun(first) : { title: '', branch: null };
  const times = timesOf(parts);
  const isActive = times.status === 'queued' || times.status === 'running';
  return {
    id: commit,
    title,
    branch,
    commit,
    ...times,
    url:
      first && parts.length === 1
        ? first.html_url
        : `https://github.com/${repository}/commit/${commit}/checks`,
    jobs,
    isCuttable: runs.some(
      (run) => isCi(run, protectedWorkflows) && (isActive ? !isOver(run) : needsRetry(run)),
    ),
  };
}

type Timed = { status: RunStatus; startedAt: string; finishedAt: string | null };

/** One failure is enough to block the version. What had ended before repeating the rest does not count its time. */
function timesOf(parts: Timed[]): Timed {
  const order = ['failed', 'running', 'queued', 'cancelled'] as const;
  const status = order.find((one) => parts.some((part) => part.status === one)) ?? 'passed';
  const isActive = status === 'running' || status === 'queued';
  const counted = isActive ? parts.filter(({ finishedAt }) => !finishedAt) : parts;
  const starts = counted.flatMap(({ startedAt }) => startedAt || []).toSorted();
  const ends = parts.flatMap(({ finishedAt }) => finishedAt ?? []).toSorted();
  return {
    status,
    startedAt: starts[0] ?? new Date().toISOString(),
    finishedAt: isActive ? null : (ends.at(-1) ?? null),
  };
}

const ofCommit = (commit: string) => `/actions/runs?head_sha=${commit}&per_page=${PAGE_SIZE}`;

const isCi = (run: CiRun, protectedWorkflows: string[]) =>
  CI_EVENTS.includes(run.event) && !protectedWorkflows.includes(workflowOf(run));

const nameOf = (run: CiRun) => run.name || workflowOf(run);

function describeWorkflow(run: CiRun, jobs: CiJob[]): Part {
  const { status, startedAt, finishedAt } = describeRun(run);
  return {
    id: String(run.id),
    name: nameOf(run),
    status: stageOf(status),
    isCut: status === 'cancelled',
    isRetryable: false,
    startedAt,
    finishedAt,
    steps: [],
    jobs,
    url: null,
  };
}
