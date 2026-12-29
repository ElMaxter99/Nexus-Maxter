import { z } from 'zod';
import { Problem } from '../http/problem';
import { request } from './github';
import { commitFiles, type RepositoryFile } from './github-setup';
import { bearer, call, read, rejection } from './request';

const NO_COMMIT = '0'.repeat(40);

type PackageFile = { version?: string; packages?: Record<string, { version?: string }> };

type VersionCommit = {
  parent: string;
  version: string;
  message: string;
  directory?: string;
  others?: RepositoryFile[];
};

/** Writes the number in package.json and its lock on top of a commit, without moving any branch. */
export async function commitVersion(
  token: string,
  repository: string,
  { parent, version, message, directory = '', others = [] }: VersionCommit,
): Promise<string> {
  const manifestPath = inDirectory(directory, 'package.json');
  const lockDirectories = [...new Set([directory, ''])];
  const [found, ...locks] = await Promise.all([
    readFile(token, repository, manifestPath, parent),
    ...lockDirectories.map((folder) =>
      readFile(token, repository, inDirectory(folder, 'package-lock.json'), parent),
    ),
  ]);
  if (!found) throw new Problem('notFound');
  const files = [{ path: manifestPath, content: withVersion(found, { directory: null, version }) }];
  for (const [index, folder] of lockDirectories.entries()) {
    const content = locks[index];
    if (!content) continue;
    files.push({
      path: inDirectory(folder, 'package-lock.json'),
      content: withVersion(content, { directory: folder === directory ? '' : directory, version }),
    });
  }
  return commitFiles(token, repository, parent, message, [...files, ...others]);
}

const CHANGELOG = 'CHANGELOG.md';

/** The one next to package.json or, without it, the one of the whole repository. */
export async function readChangelog(
  token: string,
  repository: string,
  { commit, directory = '' }: { commit: string; directory?: string },
) {
  const paths = [...new Set([inDirectory(directory, CHANGELOG), CHANGELOG])];
  const contents = await Promise.all(
    paths.map((path) => readFile(token, repository, path, commit)),
  );
  const found = contents.findIndex((content) => content !== null);
  return { path: paths[found] ?? CHANGELOG, content: contents[found] ?? null };
}

export type RefUpdate = { name: string; before: string | null; after: string };

const mutation = `mutation($input: UpdateRefsInput!) {
  updateRefs(input: $input) { clientMutationId }
}`;

/** Moves every reference or none. False when GitHub refuses any of them. */
export async function updateRefs(
  token: string,
  repository: string,
  updates: RefUpdate[],
): Promise<boolean> {
  const { node_id } = await read(
    await request(token, 'GET', `/repos/${repository}`),
    z.object({ node_id: z.string() }),
  );
  const refUpdates = updates.map(({ name, before, after }) => ({
    name,
    beforeOid: before ?? NO_COMMIT,
    afterOid: after,
  }));
  const { errors = [] } = await read(
    await request(token, 'POST', '/graphql', {
      query: mutation,
      variables: { input: { repositoryId: node_id, refUpdates } },
    }),
    z.object({ errors: z.array(z.object({ message: z.string() })).optional() }),
  );
  for (const { message } of errors) console.error('GitHub refused to move the references', message);
  return errors.length === 0;
}

const inDirectory = (directory: string, file: string) =>
  directory ? `${directory}/${file}` : file;

export async function readFile(token: string, repository: string, path: string, commit: string) {
  const encoded = path.split('/').map(encodeURIComponent).join('/');
  const response = await call(
    `https://api.github.com/repos/${repository}/contents/${encoded}?ref=${commit}`,
    {
      headers: {
        accept: 'application/vnd.github.raw+json',
        'user-agent': 'Nexus',
        'x-github-api-version': '2022-11-28',
        ...bearer(token),
      },
    },
  );
  if (response.status === 404) return null;
  if (!response.ok) throw rejection(response);
  return response.text();
}

/** Keeps the order and the indentation that npm gave the file. A lock names each of its packages. */
function withVersion(
  content: string,
  { directory, version }: { directory: string | null; version: string },
) {
  const file = parse(content);
  if (!directory) file.version = version;
  const entry = directory === null ? undefined : file.packages?.[directory];
  if (entry) entry.version = version;
  const indentation = /^[ \t]+/m.exec(content)?.[0] ?? 2;
  return `${JSON.stringify(file, null, indentation)}${content.endsWith('\n') ? '\n' : ''}`;
}

function parse(content: string): PackageFile {
  try {
    const file = JSON.parse(content);
    if (file instanceof Object) return file;
  } catch {}
  throw new Problem('notSupported', { reason: 'package' });
}
