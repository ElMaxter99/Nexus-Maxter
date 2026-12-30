import { z } from 'zod';
import type { Files } from '../domain/merge';
import { Problem } from '../http/problem';
import { firstLine, request } from './github';
import { read, rejection } from './request';

const PAGE_SIZE = 100;
const MAX_BRANCH_PAGES = 5;
const MAX_COMMIT_PAGES = 5;
const BLOBS_PER_QUERY = 50;

const branchPage = z.object({
  data: z.object({
    repository: z
      .object({
        refs: z.object({
          nodes: z.array(
            z.object({
              name: z.string(),
              target: z.object({
                messageHeadline: z.string().optional(),
                committedDate: z.string().optional(),
              }),
            }),
          ),
          pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
        }),
      })
      .nullable(),
  }),
});

export type Branch = { name: string; title: string; createdAt: string | null };

/** Every branch with its last commit, the most recent one first. */
export async function listRecentBranches(token: string, repository: string): Promise<Branch[]> {
  const [owner, name] = repository.split('/');
  const query = `query($owner: String!, $name: String!, $after: String) {
    repository(owner: $owner, name: $name) {
      refs(refPrefix: "refs/heads/", first: ${PAGE_SIZE}, after: $after) {
        nodes { name target { ... on Commit { messageHeadline committedDate } } }
        pageInfo { hasNextPage endCursor }
      }
    }
  }`;
  const readPage = async (after: string | null) => {
    const { data } = await read(
      await request(token, 'POST', '/graphql', { query, variables: { owner, name, after } }),
      branchPage,
    );
    if (!data.repository) throw new Problem('notFound');
    return data.repository.refs;
  };
  const branches: Branch[] = [];
  let after: string | null = null;
  for (let page = 0; page < MAX_BRANCH_PAGES; page++) {
    const { nodes, pageInfo }: Awaited<ReturnType<typeof readPage>> = await readPage(after);
    branches.push(
      ...nodes.map(({ name: branch, target }) => ({
        name: branch,
        title: target.messageHeadline ?? '',
        createdAt: target.committedDate ?? null,
      })),
    );
    if (!pageInfo.hasNextPage) break;
    after = pageInfo.endCursor;
  }
  return branches.sort((one, other) => (other.createdAt ?? '').localeCompare(one.createdAt ?? ''));
}

const divergence = z.object({
  status: z.enum(['identical', 'ahead', 'behind', 'diverged']),
  total_commits: z.number(),
  merge_base_commit: z.object({ sha: z.string() }),
  commits: z.array(
    z.object({
      sha: z.string(),
      html_url: z.string(),
      commit: z.object({
        message: z.string(),
        committer: z.object({ date: z.string() }).nullable(),
      }),
      parents: z.array(z.object({ sha: z.string() })),
    }),
  ),
  files: z
    .array(
      z.object({
        filename: z.string(),
        status: z.string(),
        previous_filename: z.string().optional(),
      }),
    )
    .optional(),
});

export type Divergence = {
  status: 'identical' | 'ahead' | 'behind' | 'diverged';
  mergeBase: string;
  count: number;
  /** The most recent first. In a long history, the oldest ones are missing. */
  commits: { commit: string; title: string; url: string; createdAt: string | null }[];
  parents: string[];
  renames: Map<string, string>;
  changedFiles: number;
};

/** What the head has and the base does not. */
export async function readDivergence(
  token: string,
  repository: string,
  base: string,
  head: string,
): Promise<Divergence> {
  const range = `${encodeURIComponent(base)}...${encodeURIComponent(head)}`;
  const readPage = async (page: number) =>
    read(
      await request(
        token,
        'GET',
        `/repos/${repository}/compare/${range}?per_page=${PAGE_SIZE}&page=${page}`,
      ),
      divergence,
    );
  const first = await readPage(1);
  const pages = Math.min(Math.ceil(first.total_commits / PAGE_SIZE), MAX_COMMIT_PAGES);
  const rest = await Promise.all(
    Array.from({ length: Math.max(pages - 1, 0) }, (_, at) => readPage(at + 2)),
  );
  const commits = [first, ...rest].flatMap((page) => page.commits);
  const own = new Set(commits.map(({ sha }) => sha));
  const isComplete = commits.length === first.total_commits;
  const parents = commits.flatMap((commit) => commit.parents.map(({ sha }) => sha));
  return {
    status: first.status,
    mergeBase: first.merge_base_commit.sha,
    count: first.total_commits,
    commits: commits.toReversed().map(({ sha, html_url, commit }) => ({
      commit: sha,
      title: firstLine(commit.message),
      url: html_url,
      createdAt: commit.committer?.date ?? null,
    })),
    parents: isComplete ? [...new Set(parents)].filter((sha) => !own.has(sha)) : [],
    renames: new Map(
      (first.files ?? []).flatMap(({ filename, status, previous_filename }) =>
        status === 'renamed' && previous_filename ? [[previous_filename, filename]] : [],
      ),
    ),
    changedFiles: first.files?.length ?? 0,
  };
}

export async function readFiles(token: string, repository: string, commit: string): Promise<Files> {
  const { tree, truncated } = await read(
    await request(token, 'GET', `/repos/${repository}/git/trees/${commit}?recursive=1`),
    z.object({
      tree: z.array(z.object({ path: z.string(), type: z.string(), sha: z.string() })),
      truncated: z.boolean(),
    }),
  );
  if (truncated) throw new Problem('notSupported', { reason: 'size' });
  return new Map(tree.flatMap(({ path, type, sha }) => (type === 'tree' ? [] : [[path, sha]])));
}

const blobAnswer = z.object({
  data: z.object({
    repository: z.record(
      z.string(),
      z
        .object({
          text: z.string().nullish(),
          isBinary: z.boolean().nullish(),
          isTruncated: z.boolean().optional(),
        })
        .nullable(),
    ),
  }),
});

/** The text of each content, or null for what git does not read line by line. */
export async function readTexts(
  token: string,
  repository: string,
  contents: string[],
): Promise<Map<string, string | null>> {
  const [owner, name] = repository.split('/');
  const chunks = Array.from({ length: Math.ceil(contents.length / BLOBS_PER_QUERY) }, (_, at) =>
    contents.slice(at * BLOBS_PER_QUERY, (at + 1) * BLOBS_PER_QUERY),
  );
  const found = await Promise.all(
    chunks.map(async (chunk) => {
      const fields = chunk.map((sha, at) => `o${at}: object(oid: ${JSON.stringify(sha)}) { ...B }`);
      const query = `query($owner: String!, $name: String!) {
        repository(owner: $owner, name: $name) { ${fields.join('\n')} }
      }
      fragment B on Blob { text isBinary isTruncated }`;
      const { data } = await read(
        await request(token, 'POST', '/graphql', { query, variables: { owner, name } }),
        blobAnswer,
      );
      return Promise.all(
        chunk.map(async (sha, at) => {
          const blob = data.repository[`o${at}`];
          if (blob?.isTruncated && !blob.isBinary) {
            return [sha, await readWhole(token, repository, sha)] as const;
          }
          return [sha, blob?.isBinary ? null : (blob?.text ?? null)] as const;
        }),
      );
    }),
  );
  return new Map(found.flat());
}

async function readWhole(token: string, repository: string, sha: string) {
  const response = await request(
    token,
    'GET',
    `/repos/${repository}/git/blobs/${sha}`,
    undefined,
    'application/vnd.github.raw+json',
  );
  if (!response.ok) throw rejection(response);
  return response.text();
}

export type MergeAnswer =
  { status: 'merged'; commit: string } | { status: 'current' | 'conflict' | 'protected' };

/** GitHub merges all or nothing, so when it refuses the branch stays as it was. */
export async function mergeInto(
  token: string,
  repository: string,
  { into, head, message }: { into: string; head: string; message: string },
): Promise<MergeAnswer> {
  const response = await request(token, 'POST', `/repos/${repository}/merges`, {
    base: into,
    head,
    commit_message: message,
  });
  if (response.status === 204) return { status: 'current' };
  if ([403, 409, 422].includes(response.status)) {
    const text = await response.clone().text();
    if (/merge conflict/i.test(text)) return { status: 'conflict' };
    if (/protected|rule|review|required/i.test(text)) return { status: 'protected' };
  }
  const { sha } = await read(response, z.object({ sha: z.string() }));
  return { status: 'merged', commit: sha };
}
