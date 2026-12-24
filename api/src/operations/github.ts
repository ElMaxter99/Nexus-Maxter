import { z } from 'zod';
import type { ReleaseNotes, SourceCommit } from '../domain/release-notes';
import { releaseNotes } from '../domain/release-notes';
import { bearer, call, read, rejection } from '../providers/request';

export type ChecksState = 'passed' | 'failed' | 'running' | 'none' | 'unknown';
export type ResolvedCommit = { sha: string; title: string };

const PAGE_SIZE = 100;
const LAST_PAGES = 2;

export function repositoryRequest(token: string, repository: string, path: string, body?: object) {
  return call(`https://api.github.com/repos/${repository}${path}`, {
    method: body ? 'POST' : 'GET',
    redirect: 'manual',
    headers: {
      accept: 'application/vnd.github+json',
      'user-agent': 'Nexus',
      'x-github-api-version': '2022-11-28',
      ...bearer(token),
    },
    ...(body && { body: JSON.stringify(body) }),
  });
}

export async function resolveCommit(
  token: string,
  repository: string,
  ref: string,
): Promise<ResolvedCommit | null> {
  const response = await repositoryRequest(
    token,
    repository,
    `/commits/${encodeURIComponent(ref)}`,
  );
  if (response.status === 404 || response.status === 422) return null;
  const { sha, commit } = await read(
    response,
    z.object({ sha: z.string(), commit: z.object({ message: z.string() }) }),
  );
  return { sha, title: commit.message.split('\n')[0] ?? '' };
}

export async function tagExists(token: string, repository: string, tag: string) {
  const response = await repositoryRequest(
    token,
    repository,
    `/git/ref/tags/${tag.split('/').map(encodeURIComponent).join('/')}`,
  );
  if (response.status === 404) return false;
  if (!response.ok) throw rejection(response);
  return true;
}

export async function createTag(token: string, repository: string, tag: string, commit: string) {
  const response = await repositoryRequest(token, repository, '/git/refs', {
    ref: `refs/tags/${tag}`,
    sha: commit,
  });
  if (!response.ok) throw rejection(response);
}

export async function commitChecks(
  token: string,
  repository: string,
  commit: string,
  deployWorkflows: string[],
): Promise<Exclude<ChecksState, 'unknown'>> {
  const [runs, checks, status] = await Promise.all([
    repositoryRequest(
      token,
      repository,
      `/actions/runs?head_sha=${commit}&per_page=${PAGE_SIZE}`,
    ).then((response) =>
      read(
        response,
        z.object({ workflow_runs: z.array(z.object({ path: z.string(), ...outcome })) }),
      ),
    ),
    repositoryRequest(
      token,
      repository,
      `/commits/${commit}/check-runs?per_page=${PAGE_SIZE}`,
    ).then((response) =>
      read(
        response,
        z.object({
          check_runs: z.array(
            z.object({ app: z.object({ slug: z.string() }).nullable(), ...outcome }),
          ),
        }),
      ),
    ),
    repositoryRequest(token, repository, `/commits/${commit}/status`).then((response) =>
      read(response, z.object({ state: z.string(), total_count: z.number() })),
    ),
  ]);

  const latestRuns = new Map<string, (typeof runs.workflow_runs)[number]>();
  for (const run of runs.workflow_runs) {
    const file = run.path.split('@')[0]?.split('/').at(-1) ?? '';
    if (!deployWorkflows.includes(file) && !latestRuns.has(run.path)) latestRuns.set(run.path, run);
  }
  const states = [
    ...[...latestRuns.values()].map(stateOf),
    ...checks.check_runs.filter(({ app }) => app?.slug !== 'github-actions').map(stateOf),
  ];
  if (status.total_count > 0) {
    states.push(
      status.state === 'success' ? 'passed' : status.state === 'pending' ? 'running' : 'failed',
    );
  }
  if (states.includes('failed')) return 'failed';
  if (states.includes('running')) return 'running';
  return states.includes('passed') ? 'passed' : 'none';
}

const outcome = { status: z.string().nullable(), conclusion: z.string().nullable() };

function stateOf({ status, conclusion }: { status: string | null; conclusion: string | null }) {
  if (status !== 'completed') return 'running';
  if (conclusion === 'success') return 'passed';
  return conclusion === 'neutral' || conclusion === 'skipped' ? 'none' : 'failed';
}

export async function runnersState(
  token: string,
  repository: string,
): Promise<'online' | 'offline' | 'none'> {
  const { runners } = await read(
    await repositoryRequest(token, repository, `/actions/runners?per_page=${PAGE_SIZE}`),
    z.object({ runners: z.array(z.object({ status: z.string() })) }),
  );
  if (runners.length === 0) return 'none';
  return runners.some(({ status }) => status === 'online') ? 'online' : 'offline';
}

const comparison = z.object({
  total_commits: z.number(),
  commits: z.array(
    z.object({
      sha: z.string(),
      commit: z.object({ message: z.string() }),
      parents: z.array(z.object({ sha: z.string() })),
    }),
  ),
});

export async function changesBetween(
  token: string,
  repository: string,
  base: string,
  head: string,
): Promise<ReleaseNotes> {
  const range = `${encodeURIComponent(base)}...${encodeURIComponent(head)}`;
  const page = async (number: number) =>
    read(
      await repositoryRequest(
        token,
        repository,
        `/compare/${range}?per_page=${PAGE_SIZE}&page=${number}`,
      ),
      comparison,
    );
  const first = await page(1);
  const lastPage = Math.ceil(first.total_commits / PAGE_SIZE);
  const from = Math.max(2, lastPage - LAST_PAGES + 1);
  const numbers = Array.from({ length: Math.max(0, lastPage - from + 1) }, (_, at) => from + at);
  const rest = await Promise.all(numbers.map(page));
  const commits = [first, ...rest].flatMap(({ commits: found }) =>
    found.map(
      ({ sha, commit, parents }): SourceCommit => ({
        sha,
        message: commit.message,
        parents: parents.map((parent) => parent.sha),
      }),
    ),
  );
  return releaseNotes(commits, commits.length < first.total_commits);
}
