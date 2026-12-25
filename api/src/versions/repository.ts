import { z } from 'zod';
import { Problem } from '../http/problem';
import { compareCommits, request } from '../providers/github';
import { createBranch } from '../providers/github-setup';
import { read, rejection } from '../providers/request';
import { WORKFLOWS_DIRECTORY } from '../templates/workflow';

const TAGS = 100;

const blob = z.object({ text: z.string().nullish() }).nullable();
const answer = z.object({
  data: z.object({
    repository: z
      .looseObject({
        tags: z.object({ nodes: z.array(z.object({ name: z.string() })) }),
        manifest: blob,
        workflows: z
          .object({ entries: z.array(z.object({ name: z.string(), object: blob })).optional() })
          .nullable(),
      })
      .nullable(),
  }),
});
const branchHead = z.object({ target: z.object({ oid: z.string() }) }).nullable();

export type RepositoryState = {
  heads: Record<string, string>;
  tags: string[];
  /** The number in package.json, null when it has none and undefined without the file. */
  written: string | null | undefined;
  workflows: Record<string, string>;
};

/** Reads at once everything a version depends on, as the source branch has it. */
export async function readVersionState(
  token: string,
  repository: string,
  { source, branches, manifest }: { source: string; branches: string[]; manifest: string },
): Promise<RepositoryState> {
  const [owner, name] = repository.split('/');
  const names = [...new Set([source, ...branches])];
  const literal = JSON.stringify;
  const heads = names
    .map(
      (branch, at) =>
        `b${at}: ref(qualifiedName: ${literal(`refs/heads/${branch}`)}) { target { oid } }`,
    )
    .join('\n');
  const query = `query($owner: String!, $name: String!) {
    repository(owner: $owner, name: $name) {
      ${heads}
      tags: refs(refPrefix: "refs/tags/", first: ${TAGS}, orderBy: { field: TAG_COMMIT_DATE, direction: DESC }) {
        nodes { name }
      }
      manifest: object(expression: ${literal(`${source}:${manifest}`)}) { ...B }
      workflows: object(expression: ${literal(`${source}:${WORKFLOWS_DIRECTORY}`)}) {
        ... on Tree { entries { name object { ...B } } }
      }
    }
  }
  fragment B on Blob { text }`;
  const { data } = await read(
    await request(token, 'POST', '/graphql', { query, variables: { owner, name } }),
    answer,
  );
  const found = data.repository;
  if (!found) throw new Problem('notFound');
  return {
    heads: Object.fromEntries(
      names.flatMap((branch, at) => {
        const head = branchHead.safeParse(found[`b${at}`] ?? null).data;
        return head ? [[branch, head.target.oid] as const] : [];
      }),
    ),
    tags: found.tags.nodes.map((tag) => tag.name),
    written: found.manifest ? versionIn(found.manifest.text ?? '') : undefined,
    workflows: Object.fromEntries(
      (found.workflows?.entries ?? []).map((entry) => [entry.name, entry.object?.text ?? '']),
    ),
  };
}

function versionIn(content: string) {
  try {
    return z.object({ version: z.string() }).safeParse(JSON.parse(content)).data?.version ?? null;
  } catch {
    return null;
  }
}

export async function listFiles(token: string, repository: string, ref: string) {
  const { tree } = await read(
    await request(
      token,
      'GET',
      `/repos/${repository}/git/trees/${encodeURIComponent(ref)}?recursive=1`,
    ),
    z.object({ tree: z.array(z.object({ path: z.string(), type: z.string() })) }),
  );
  return tree
    .filter(({ path, type }) => type === 'blob' && !path.includes('node_modules/'))
    .map(({ path }) => path);
}

export async function listManifests(token: string, repository: string, branch: string) {
  const files = await listFiles(token, repository, branch);
  return files
    .filter((path) => /(^|\/)package\.json$/.test(path))
    .sort((one, other) => one.split('/').length - other.split('/').length);
}

const createdCommit = z.object({ sha: z.string(), tree: z.object({ sha: z.string() }) });

export async function readCommit(token: string, repository: string, commit: string) {
  const { tree, message } = await read(
    await request(token, 'GET', `/repos/${repository}/git/commits/${commit}`),
    createdCommit.extend({ message: z.string() }),
  );
  return { tree: tree.sha, message };
}

export async function createCommit(
  token: string,
  repository: string,
  values: { message: string; tree: string; parents: string[] },
) {
  const { sha } = await read(
    await request(token, 'POST', `/repos/${repository}/git/commits`, values),
    createdCommit,
  );
  return sha;
}

export type MergeResult =
  { status: 'merged'; commit: string; tree: string } | { status: 'conflict'; files: string[] };

/** GitHub only merges into a branch, so it does it in one that lives for that long. */
export async function mergeApart(
  token: string,
  repository: string,
  { name, base, head, message }: { name: string; base: string; head: string; message: string },
): Promise<MergeResult> {
  await createBranch(token, repository, name, base);
  try {
    const response = await request(token, 'POST', `/repos/${repository}/merges`, {
      base: name,
      head,
      commit_message: message,
    });
    if (response.status === 409) {
      return { status: 'conflict', files: await changedInBoth(token, repository, base, head) };
    }
    const { sha, commit } = await read(
      response,
      z.object({ sha: z.string(), commit: createdCommit.pick({ tree: true }) }),
    );
    return { status: 'merged', commit: sha, tree: commit.tree.sha };
  } finally {
    await removeBranch(token, repository, name).catch(console.error);
  }
}

async function removeBranch(token: string, repository: string, name: string) {
  const response = await request(token, 'DELETE', `/repos/${repository}/git/refs/heads/${name}`);
  if (!response.ok) throw rejection(response);
}

/** GitHub does not tell which files collide, only which ones changed on each side. */
async function changedInBoth(token: string, repository: string, one: string, other: string) {
  const changed = async (base: string, head: string) => {
    const { files = [] } = await read(
      await request(token, 'GET', `/repos/${repository}/compare/${base}...${head}?per_page=1`),
      z.object({ files: z.array(z.object({ filename: z.string() })).optional() }),
    );
    return files.map(({ filename }) => filename);
  };
  const [ours, theirs] = await Promise.all([changed(other, one), changed(one, other)]);
  return ours.filter((path) => theirs.includes(path));
}

export async function compareTips(token: string, repository: string, base: string, head: string) {
  const comparison = await compareCommits(token, repository, base, head);
  if (!comparison) throw new Problem('providerRejected', { reason: 'missing' });
  return comparison;
}
