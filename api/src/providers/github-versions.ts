import { z } from 'zod';
import { Problem } from '../http/problem';
import { request } from './github';
import { read, rejection } from './request';

export type RefUpdate = { name: string; before: string | null; after: string | null };

const NO_COMMIT = '0'.repeat(40);
const PACKAGE_VERSION = /^(\s*"version"\s*:\s*")[^"]*/m;
const LOCK_VERSION = /^(\{\s*"name":\s*"[^"]*",\s*"version":\s*")[^"]*/;
const LOCK_ROOT_VERSION =
  /("packages":\s*\{\s*"":\s*\{\s*"name":\s*"[^"]*",\s*"version":\s*")[^"]*/;

const created = z.object({ sha: z.string() });

export async function readFile(token: string, repository: string, path: string, ref: string) {
  const response = await request(
    token,
    'GET',
    `/repos/${repository}/contents/${path}?ref=${encodeURIComponent(ref)}`,
    undefined,
    'application/vnd.github.raw+json',
  );
  if (response.status === 404) return null;
  if (!response.ok) throw rejection(response);
  return response.text();
}

/** Adds a commit with the new number on top of `parent`, without moving any branch. */
export async function commitVersion(
  token: string,
  repository: string,
  {
    parent,
    version,
    message,
    directory = '',
  }: { parent: string; version: string; message: string; directory?: string },
): Promise<string> {
  const pathOf = (name: string) => [...directory.split('/').filter(Boolean), name].join('/');
  const [manifest, lock, { tree }] = await Promise.all([
    readFile(token, repository, pathOf('package.json'), parent),
    readFile(token, repository, pathOf('package-lock.json'), parent),
    request(token, 'GET', `/repos/${repository}/git/commits/${parent}`).then((response) =>
      read(response, z.object({ tree: created })),
    ),
  ]);
  if (!manifest) throw new Problem('repositoryNotReady');
  const files = [
    { path: pathOf('package.json'), content: withVersion(manifest, version) },
    ...(lock
      ? [{ path: pathOf('package-lock.json'), content: withLockVersion(lock, version) }]
      : []),
  ];
  const write = async (kind: 'trees' | 'commits', body: object) =>
    read(await request(token, 'POST', `/repos/${repository}/git/${kind}`, body), created);
  const updated = await write('trees', {
    base_tree: tree.sha,
    tree: files.map((file) => ({ ...file, mode: '100644', type: 'blob' })),
  });
  const commit = await write('commits', { message, tree: updated.sha, parents: [parent] });
  return commit.sha;
}

export const withVersion = (manifest: string, version: string) =>
  manifest.replace(PACKAGE_VERSION, `$1${version}`);

export const withLockVersion = (lock: string, version: string) =>
  lock.replace(LOCK_VERSION, `$1${version}`).replace(LOCK_ROOT_VERSION, `$1${version}`);

/** An annotated tag that nothing points to yet: `updateRefs` puts it in place. */
export async function createTagObject(
  token: string,
  repository: string,
  { tag, message, commit }: { tag: string; message: string; commit: string },
): Promise<string> {
  const body = { tag, message, object: commit, type: 'commit' };
  const { sha } = await read(
    await request(token, 'POST', `/repos/${repository}/git/tags`, body),
    created,
  );
  return sha;
}

/** Moves every branch and tag at once, or none if any of them is no longer where it was. */
export async function updateRefs(
  token: string,
  repository: string,
  updates: RefUpdate[],
  { force = false }: { force?: boolean } = {},
): Promise<boolean> {
  const { node_id } = await read(
    await request(token, 'GET', `/repos/${repository}`),
    z.object({ node_id: z.string() }),
  );
  const { errors } = await read(
    await request(token, 'POST', '/graphql', {
      query:
        'mutation ($input: UpdateRefsInput!) { updateRefs(input: $input) { clientMutationId } }',
      variables: {
        input: {
          repositoryId: node_id,
          refUpdates: updates.map(({ name, before, after }) => ({
            name,
            beforeOid: before ?? NO_COMMIT,
            afterOid: after ?? NO_COMMIT,
            force,
          })),
        },
      },
    }),
    z.object({ errors: z.array(z.object({ message: z.string() })).optional() }),
  );
  if (errors?.length) console.error('Refs not updated', errors);
  return !errors?.length;
}
