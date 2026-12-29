import { z } from 'zod';
import type { RepositorySnapshot } from '../templates/template';
import { WORKFLOWS_DIRECTORY } from '../templates/workflow';
import { type Repository, request } from './github';
import { read, rejection } from './request';

const blob = z.object({ text: z.string().nullish() }).nullable();
const contents = z.object({
  data: z.object({
    repository: z
      .looseObject({
        nameWithOwner: z.string(),
        isPrivate: z.boolean(),
        defaultBranchRef: z
          .object({ name: z.string(), target: z.object({ oid: z.string() }) })
          .nullable(),
        workflows: z
          .object({
            entries: z.array(z.object({ name: z.string(), object: blob })).optional(),
          })
          .nullable(),
      })
      .nullable(),
  }),
});

export type RepositoryState = { snapshot: RepositorySnapshot; commit: string };

export async function readState(
  token: string,
  repository: string,
  paths: string[],
): Promise<RepositoryState | null> {
  const [owner, name] = repository.split('/');
  const files = paths
    .map(
      (path, index) => `f${index}: object(expression: ${JSON.stringify(`HEAD:${path}`)}) { ...B }`,
    )
    .join('\n');
  const query = `query($owner: String!, $name: String!) {
    repository(owner: $owner, name: $name) {
      nameWithOwner
      isPrivate
      defaultBranchRef { name target { oid } }
      workflows: object(expression: "HEAD:${WORKFLOWS_DIRECTORY}") {
        ... on Tree { entries { name object { ...B } } }
      }
      ${files}
    }
  }
  fragment B on Blob { text }`;
  const { data } = await read(
    await request(token, 'POST', '/graphql', { query, variables: { owner, name } }),
    contents,
  );
  const found = data.repository;
  if (!found?.defaultBranchRef) return null;

  const entries = (found.workflows?.entries ?? []).map(
    (entry) => [`${WORKFLOWS_DIRECTORY}/${entry.name}`, entry.object] as const,
  );
  const requested = paths.map((path, index) => [path, blob.parse(found[`f${index}`])] as const);
  return {
    commit: found.defaultBranchRef.target.oid,
    snapshot: {
      fullName: found.nameWithOwner,
      private: found.isPrivate,
      defaultBranch: found.defaultBranchRef.name,
      files: Object.fromEntries(
        [...entries, ...requested].flatMap(([path, file]) =>
          file ? [[path, file.text ?? ''] as const] : [],
        ),
      ),
    },
  };
}

const REPOSITORIES_PER_QUERY = 50;
const packageFile = z.object({
  name: z.string().optional(),
  version: z.string().optional(),
  private: z.boolean().optional(),
});
const packageFiles = z.object({
  data: z.record(z.string(), z.object({ object: blob }).nullable()),
});

export async function readPackageFiles(token: string, repositories: Repository[]) {
  const chunks = Array.from(
    { length: Math.ceil(repositories.length / REPOSITORIES_PER_QUERY) },
    (_, index) =>
      repositories.slice(index * REPOSITORIES_PER_QUERY, (index + 1) * REPOSITORIES_PER_QUERY),
  );
  const found = await Promise.all(
    chunks.map(async (chunk) => {
      const fields = chunk.map((repository, index) => {
        const [owner, name] = repository.name.split('/').map((part) => JSON.stringify(part));
        return `r${index}: repository(owner: ${owner}, name: ${name}) {
          object(expression: "HEAD:package.json") { ... on Blob { text } }
        }`;
      });
      const query = `{ ${fields.join('\n')} }`;
      const { data } = await read(
        await request(token, 'POST', '/graphql', { query }),
        packageFiles,
      );
      return chunk.map(({ name }, index) => ({
        repository: name,
        file: packageFile.safeParse(parseJson(data[`r${index}`]?.object?.text)).data,
      }));
    }),
  );
  return found.flat().flatMap(({ repository, file }) => (file ? [{ repository, file }] : []));
}

function parseJson(content: string | null | undefined): unknown {
  try {
    return JSON.parse(content ?? '');
  } catch {
    return undefined;
  }
}

const sha = z.object({ sha: z.string() });

export type RepositoryFile = { path: string; content: string };

export async function commitFiles(
  token: string,
  repository: string,
  parent: string,
  message: string,
  files: (RepositoryFile | { path: string; content: null })[],
  author?: { name: string; email: string },
): Promise<string> {
  const { tree } = await read(
    await request(token, 'GET', `/repos/${repository}/git/commits/${parent}`),
    z.object({ tree: sha }),
  );
  const created = await read(
    await request(token, 'POST', `/repos/${repository}/git/trees`, {
      base_tree: tree.sha,
      tree: files.map(({ path, content }) => ({
        path,
        mode: '100644',
        type: 'blob',
        ...(content === null ? { sha: null } : { content }),
      })),
    }),
    sha,
  );
  const commit = await read(
    await request(token, 'POST', `/repos/${repository}/git/commits`, {
      message,
      tree: created.sha,
      parents: [parent],
      ...(author && { author }),
    }),
    sha,
  );
  return commit.sha;
}

/** The default branch when none is given. */
export async function readHead(token: string, repository: string, branch: string | null) {
  const name =
    branch ??
    (
      await read(
        await request(token, 'GET', `/repos/${repository}`),
        z.object({ default_branch: z.string() }),
      )
    ).default_branch;
  const { object } = await read(
    await request(token, 'GET', `/repos/${repository}/git/ref/heads/${name}`),
    z.object({ object: sha }),
  );
  return { branch: name, commit: object.sha };
}

export async function branchExists(token: string, repository: string, branch: string) {
  const response = await request(token, 'GET', `/repos/${repository}/git/ref/heads/${branch}`);
  if (response.status === 404) return false;
  if (!response.ok) throw rejection(response);
  return true;
}

export const createBranch = (token: string, repository: string, branch: string, commit: string) =>
  createReference(token, repository, `refs/heads/${branch}`, commit);

export const createTag = (token: string, repository: string, tag: string, commit: string) =>
  createReference(token, repository, `refs/tags/${tag}`, commit);

async function createReference(token: string, repository: string, ref: string, commit: string) {
  await read(
    await request(token, 'POST', `/repos/${repository}/git/refs`, { ref, sha: commit }),
    z.object({ ref: z.string() }),
  );
}

export type PullRequest = { number: number; url: string };

const pullRequest = z
  .object({ number: z.number(), html_url: z.string() })
  .transform(({ number, html_url }): PullRequest => ({ number, url: html_url }));

export async function findPullRequest(token: string, repository: string, branch: string) {
  const [owner] = repository.split('/');
  const search = new URLSearchParams({ state: 'open', head: `${owner}:${branch}` });
  const found = await read(
    await request(token, 'GET', `/repos/${repository}/pulls?${search}`),
    z.array(pullRequest),
  );
  return found[0] ?? null;
}

export async function openPullRequest(
  token: string,
  repository: string,
  values: { title: string; body: string; head: string; base: string },
) {
  return read(await request(token, 'POST', `/repos/${repository}/pulls`, values), pullRequest);
}

export async function listSecretNames(token: string, repository: string) {
  const { secrets } = await read(
    await request(token, 'GET', `/repos/${repository}/actions/secrets?per_page=100`),
    z.object({ secrets: z.array(z.object({ name: z.string() })) }),
  );
  return secrets.map(({ name }) => name);
}

export async function readSecretsKey(token: string, repository: string) {
  const { key_id, key } = await read(
    await request(token, 'GET', `/repos/${repository}/actions/secrets/public-key`),
    z.object({ key_id: z.string(), key: z.string() }),
  );
  return { keyId: key_id, key };
}

export async function saveSecret(
  token: string,
  repository: string,
  { name, keyId, encryptedValue }: { name: string; keyId: string; encryptedValue: string },
) {
  const response = await request(token, 'PUT', `/repos/${repository}/actions/secrets/${name}`, {
    key_id: keyId,
    encrypted_value: encryptedValue,
  });
  if (!response.ok) throw rejection(response);
}

export async function deleteSecret(token: string, repository: string, name: string) {
  const response = await request(token, 'DELETE', `/repos/${repository}/actions/secrets/${name}`);
  if (!response.ok && response.status !== 404) throw rejection(response);
}
