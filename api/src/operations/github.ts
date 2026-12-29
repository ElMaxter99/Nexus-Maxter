import { z } from 'zod';
import {
  type PullRequestTitles,
  type ReleaseNotes,
  releaseNotes,
  type SourceCommit,
  untitledPullRequests,
} from '../domain/release-notes';
import { request } from '../providers/github';
import { bearer, call, read } from '../providers/request';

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
      ...(token && bearer(token)),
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

export const resolveTag = (token: string, repository: string, tag: string) =>
  resolveCommit(token, repository, `tags/${tag}`);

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

  const states = [
    ...latestRuns(runs.workflow_runs, deployWorkflows).map(stateOf),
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

/** The last run of each workflow, without the ones that deploy. */
export function latestRuns<Run extends { path: string }>(runs: Run[], deployWorkflows: string[]) {
  const latest = new Map<string, Run>();
  for (const run of runs) {
    const file = run.path.split('@')[0]?.split('/').at(-1) ?? '';
    if (!deployWorkflows.includes(file) && !latest.has(run.path)) latest.set(run.path, run);
  }
  return [...latest.values()];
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
  const titles = await pullRequestTitles(token, repository, commits);
  return releaseNotes(commits, commits.length < first.total_commits, titles);
}

const TITLES_PER_QUERY = 50;
const titlesAnswer = z.object({
  data: z
    .object({
      repository: z.record(z.string(), z.object({ title: z.string() }).nullable()).nullish(),
    })
    .nullish(),
});

/** GitHub does not always write the title in the merge, and does not say it without a token. */
export async function pullRequestTitles(
  token: string,
  repository: string,
  commits: SourceCommit[],
): Promise<PullRequestTitles> {
  const numbers = token ? untitledPullRequests(commits) : [];
  const [owner, name] = repository.split('/');
  const chunks = Array.from({ length: Math.ceil(numbers.length / TITLES_PER_QUERY) }, (_, at) =>
    numbers.slice(at * TITLES_PER_QUERY, (at + 1) * TITLES_PER_QUERY),
  );
  const found = await Promise.all(
    chunks.map(async (chunk) => {
      const fields = chunk.map((number) => `p${number}: pullRequest(number: ${number}) { title }`);
      const query = `query($owner: String!, $name: String!) {
        repository(owner: $owner, name: $name) { ${fields.join('\n')} }
      }`;
      const { data } = await read(
        await request(token, 'POST', '/graphql', { query, variables: { owner, name } }),
        titlesAnswer,
      );
      return chunk.flatMap((number) => {
        const title = data?.repository?.[`p${number}`]?.title;
        return title ? [[number, title] as const] : [];
      });
    }),
  );
  return new Map(found.flat());
}
