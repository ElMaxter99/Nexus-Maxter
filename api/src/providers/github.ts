import semver from 'semver';
import { z } from 'zod';
import { branchComparisons } from '../db/schema';
import type { CommitComparison } from '../domain/pending';
import { Problem } from '../http/problem';
import { appToken, signAppToken } from '../security/app-token';
import { basic, bearer, call, read, rejection } from './request';

const API = 'https://api.github.com';
const LOGIN = 'https://github.com/login/oauth';
const HEADERS = {
  accept: 'application/vnd.github+json',
  'user-agent': 'Nexus',
  'x-github-api-version': '2022-11-28',
};

export type GitHubApp = {
  appId: string;
  slug: string;
  clientId: string;
  clientSecret: string;
  privateKey: string;
  webhookSecret: string;
};

export type Installation = { id: number; account: string; kind: 'personal' | 'organization' };

const user = z.object({ id: z.number(), login: z.string() });
const installationPage = z.object({
  installations: z.array(
    z.object({
      id: z.number(),
      account: z.object({ id: z.number(), login: z.string(), type: z.string() }).nullable(),
    }),
  ),
});

export function authorizationUrl(
  app: GitHubApp,
  { state, challenge, redirect }: { state: string; challenge: string; redirect: string },
) {
  return `${LOGIN}/authorize?${new URLSearchParams({
    client_id: app.clientId,
    redirect_uri: redirect,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  })}`;
}

export const installationUrl = ({ slug }: GitHubApp) =>
  `https://github.com/apps/${slug}/installations/new`;

export async function exchangeCode(
  app: Pick<GitHubApp, 'clientId' | 'clientSecret'>,
  parameters: { code: string; code_verifier?: string; redirect_uri?: string },
) {
  const response = await call(`${LOGIN}/access_token`, {
    method: 'POST',
    headers: { accept: 'application/json', 'user-agent': HEADERS['user-agent'] },
    body: new URLSearchParams({
      client_id: app.clientId,
      client_secret: app.clientSecret,
      ...parameters,
    }),
  });
  return read(
    response,
    z.object({ access_token: z.string().optional(), error: z.string().optional() }),
  );
}

export async function readUser(token: string) {
  return read(await call(`${API}/user`, { headers: { ...HEADERS, ...bearer(token) } }), user);
}

export async function ownInstallations(
  token: string,
  owner: z.infer<typeof user>,
): Promise<Installation[]> {
  const headers = { ...HEADERS, ...bearer(token) };
  const { installations } = await read(
    await call(`${API}/user/installations?per_page=100`, { headers }),
    installationPage,
  );
  const owned = await Promise.all(
    installations.map(async ({ id, account }): Promise<Installation | null> => {
      if (!account) return null;
      if (account.id === owner.id) return { id, account: account.login, kind: 'personal' };
      if (account.type !== 'Organization') return null;
      const administers = await isAdministrator(headers, account.login);
      return administers ? { id, account: account.login, kind: 'organization' } : null;
    }),
  );
  return owned.filter((installation) => installation !== null);
}

async function isAdministrator(headers: Record<string, string>, organization: string) {
  const response = await call(`${API}/user/memberships/orgs/${encodeURIComponent(organization)}`, {
    headers,
  });
  if (response.status === 404) return false;
  const membership = await read(response, z.object({ role: z.string(), state: z.string() }));
  return membership.role === 'admin' && membership.state === 'active';
}

export async function revokeUserToken(app: GitHubApp, token: string) {
  await call(`${API}/applications/${app.clientId}/token`, {
    method: 'DELETE',
    headers: { ...HEADERS, ...basic(app.clientId, app.clientSecret) },
    body: JSON.stringify({ access_token: token }),
  });
}

export type Permissions = Record<string, 'read' | 'write'>;

export async function installationToken(
  app: GitHubApp,
  { id }: Pick<Installation, 'id'>,
  access: { permissions: Permissions; repositories?: string[] },
  now: Date,
): Promise<string | null> {
  const issued = await call(`${API}/app/installations/${id}/access_tokens`, {
    method: 'POST',
    headers: { ...HEADERS, ...bearer(await appToken(app.appId, app.privateKey, now)) },
    body: JSON.stringify(access),
  });
  if (issued.status === 404) return null;
  if (issued.status === 422) throw new Problem('providerRejected', { reason: 'permissions' });
  return (await read(issued, z.object({ token: z.string() }))).token;
}

export async function repositoryInstallation(
  app: GitHubApp,
  repository: string,
  now: Date,
): Promise<number | null> {
  const token = await appToken(app.appId, app.privateKey, now);
  const response = await call(`${API}/repos/${repository}/installation`, {
    headers: { ...HEADERS, ...bearer(token) },
  });
  if (response.status === 404) return null;
  return (await read(response, z.object({ id: z.number() }))).id;
}

export async function countRepositories(app: GitHubApp, installation: Installation, now: Date) {
  const permissions: Permissions = { metadata: 'read' };
  const token = await installationToken(app, installation, { permissions }, now);
  if (!token) return null;
  const page = await read(
    await call(`${API}/installation/repositories?per_page=1`, {
      headers: { ...HEADERS, ...bearer(token) },
    }),
    z.object({ total_count: z.number() }),
  );
  return page.total_count;
}

export async function verifyApp(app: Omit<GitHubApp, 'slug'>, now: Date): Promise<string> {
  const token = await signAppToken(app.appId, app.privateKey, now).catch(() => {
    throw new Problem('providerRejected', { reason: 'privateKey' });
  });
  const [response, exchange] = await Promise.all([
    call(`${API}/app`, { headers: { ...HEADERS, ...bearer(token) } }),
    exchangeCode(app, { code: 'nexus-check' }),
  ]);
  if (response.status === 401) throw new Problem('providerRejected', { reason: 'privateKey' });
  if (response.status === 404) throw new Problem('providerRejected', { reason: 'appId' });
  if (!response.ok) throw rejection(response);
  const { slug, client_id } = await read(
    response,
    z.object({ slug: z.string(), client_id: z.string() }),
  );
  if (client_id !== app.clientId) throw new Problem('providerRejected', { reason: 'clientId' });
  if (exchange.error !== 'bad_verification_code') {
    throw new Problem('providerRejected', { reason: 'clientSecret' });
  }
  return slug;
}

export type Repository = { name: string; private: boolean; defaultBranch: string };

const PAGE_SIZE = 100;
const MAX_COMMIT_PAGES = 10;
const MAX_PAGES = 5;

const get = (path: string, token: string) => request(token, 'GET', path);

export const request = (
  token: string,
  method: string,
  path: string,
  body?: object,
  accept = HEADERS.accept,
) =>
  call(`${API}${path}`, {
    method,
    headers: { ...HEADERS, accept, ...(token && bearer(token)) },
    ...(body && { body: JSON.stringify(body) }),
  });

export async function listRepositories(token: string): Promise<Repository[]> {
  const found: Repository[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const { repositories } = await read(
      await get(`/installation/repositories?per_page=${PAGE_SIZE}&page=${page}`, token),
      z.object({
        repositories: z.array(
          z.object({
            full_name: z.string(),
            private: z.boolean(),
            default_branch: z.string(),
            archived: z.boolean(),
          }),
        ),
      }),
    );
    for (const { full_name, default_branch, archived, ...repository } of repositories) {
      if (!archived) {
        found.push({ name: full_name, private: repository.private, defaultBranch: default_branch });
      }
    }
    if (repositories.length < PAGE_SIZE) break;
  }
  return found;
}

export async function readRepository(token: string, repository: string): Promise<Repository> {
  const { full_name, default_branch, ...found } = await read(
    await get(`/repos/${repository}`, token),
    z.object({ full_name: z.string(), private: z.boolean(), default_branch: z.string() }),
  );
  return { name: full_name, private: found.private, defaultBranch: default_branch };
}

export async function listBranches(token: string, repository: string): Promise<string[]> {
  const branches = await read(
    await get(`/repos/${repository}/branches?per_page=${PAGE_SIZE}`, token),
    z.array(z.object({ name: z.string() })),
  );
  return branches.map(({ name }) => name);
}

export async function listWorkflows(token: string, repository: string) {
  const { workflows } = await read(
    await get(`/repos/${repository}/actions/workflows?per_page=${PAGE_SIZE}`, token),
    z.object({
      workflows: z.array(z.object({ name: z.string(), path: z.string(), state: z.string() })),
    }),
  );
  return workflows
    .filter(({ path, state }) => state === 'active' && path.startsWith('.github/workflows/'))
    .map(({ name, path }) => ({ name, file: path.replace('.github/workflows/', '') }));
}

export async function branchHead(token: string, repository: string, branch: string) {
  const response = await get(`/repos/${repository}/branches/${encodeURIComponent(branch)}`, token);
  if (response.status === 404) return null;
  const { commit } = await read(response, z.object({ commit: z.object({ sha: z.string() }) }));
  return commit.sha;
}

const FILES_LIMIT = 300;
const comparison = z.object({
  status: z.enum(branchComparisons),
  ahead_by: z.number(),
  files: z
    .array(
      z.object({
        filename: z.string(),
        status: z.string().optional(),
        sha: z.string().nullish(),
        previous_filename: z.string().optional(),
      }),
    )
    .optional(),
});

/** The files come with their content, or as null when GitHub cannot list them all. */
async function readComparison(token: string, repository: string, base: string, head: string) {
  const range = `${encodeURIComponent(base)}...${encodeURIComponent(head)}`;
  const response = await get(`/repos/${repository}/compare/${range}?per_page=1`, token);
  if (response.status === 404) return null;
  const { status, ahead_by, files } = await read(response, comparison);
  return {
    status,
    aheadBy: ahead_by,
    files:
      files && files.length < FILES_LIMIT
        ? files.map(({ filename, status, sha, previous_filename }) =>
            JSON.stringify([filename, status, sha, previous_filename]),
          )
        : null,
  };
}

export async function compareCommits(
  token: string,
  repository: string,
  base: string,
  head: string,
): Promise<CommitComparison | null> {
  if (base === head) return { status: 'identical', aheadBy: 0 };
  const found = await readComparison(token, repository, base, head);
  return found && { status: found.status, aheadBy: found.aheadBy };
}

/** Like comparing commits, but what was squashed into the base no longer counts as missing. */
export async function compareContents(
  token: string,
  repository: string,
  base: string,
  head: string,
): Promise<CommitComparison | null> {
  if (base === head) return { status: 'identical', aheadBy: 0 };
  const found = await readComparison(token, repository, base, head);
  if (!found) return null;
  const { status, aheadBy, files } = found;
  if (files && status === 'ahead' && files.length === 0) return { status: 'identical', aheadBy: 0 };
  if (files && status === 'diverged') {
    const reverse = files.length > 0 && (await readComparison(token, repository, head, base));
    const present = new Set(reverse ? reverse.files : []);
    if (files.every((file) => present.has(file))) return { status: 'behind', aheadBy: 0 };
  }
  return { status, aheadBy };
}

const comparedCommits = z.object({
  total_commits: z.number(),
  commits: z.array(
    z.object({
      sha: z.string(),
      html_url: z.string(),
      commit: z.object({
        message: z.string(),
        committer: z.object({ date: z.string() }).nullable(),
      }),
    }),
  ),
});

export async function listCommits(token: string, repository: string, base: string, head: string) {
  const range = `${encodeURIComponent(base)}...${encodeURIComponent(head)}`;
  const readPage = async (page: number) =>
    read(
      await get(`/repos/${repository}/compare/${range}?per_page=${PAGE_SIZE}&page=${page}`, token),
      comparedCommits,
    );
  const first = await readPage(1);
  const pageCount = Math.min(Math.ceil(first.total_commits / PAGE_SIZE), MAX_COMMIT_PAGES);
  const rest = await Promise.all(
    Array.from({ length: Math.max(pageCount - 1, 0) }, (_, index) => readPage(index + 2)),
  );
  return [first, ...rest]
    .flatMap(({ commits }) => commits)
    .toReversed()
    .map(describeCommit);
}

const RECENT_COMMITS = 10;

export async function listRecentCommits(token: string, repository: string, ref: string) {
  const query = new URLSearchParams({ sha: ref, per_page: String(RECENT_COMMITS) });
  const commits = await read(
    await get(`/repos/${repository}/commits?${query}`, token),
    comparedCommits.shape.commits,
  );
  return commits.map(describeCommit);
}

const describeCommit = ({
  sha,
  html_url,
  commit,
}: z.infer<typeof comparedCommits>['commits'][number]) => ({
  commit: sha,
  title: firstLine(commit.message),
  url: html_url,
  createdAt: commit.committer?.date ?? null,
});

const MAX_CHANGE_PAGES = 3;
const readableChanges = z.object({
  total_commits: z.number(),
  commits: z.array(
    z.object({
      sha: z.string(),
      commit: z.object({ message: z.string() }),
      parents: z.array(z.object({ sha: z.string() })),
    }),
  ),
  files: z.array(z.unknown()).default([]),
});

export async function readChanges(token: string, repository: string, base: string, head: string) {
  const range = `${encodeURIComponent(base)}...${encodeURIComponent(head)}`;
  const readPage = async (page: number) =>
    read(
      await get(`/repos/${repository}/compare/${range}?per_page=${PAGE_SIZE}&page=${page}`, token),
      readableChanges,
    );
  const first = await readPage(1);
  const pageCount = Math.min(Math.ceil(first.total_commits / PAGE_SIZE), MAX_CHANGE_PAGES);
  const rest = await Promise.all(
    Array.from({ length: Math.max(pageCount - 1, 0) }, (_, index) => readPage(index + 2)),
  );
  return {
    // GitHub only lists the files in the first page.
    changedFiles: first.files.length,
    commits: [first, ...rest].flatMap(({ commits }) =>
      commits.map(({ sha, commit, parents }) => ({
        sha,
        message: commit.message,
        parents: parents.map((parent) => parent.sha),
      })),
    ),
  };
}

export const firstLine = (message: string) => message.split('\n', 1)[0]?.slice(0, 200) ?? '';

export async function listBranchCommits(token: string, repository: string, branch: string) {
  const commits = await read(
    await get(`/repos/${repository}/commits?sha=${encodeURIComponent(branch)}&per_page=30`, token),
    z.array(z.object({ sha: z.string(), commit: z.object({ message: z.string() }) })),
  );
  return commits.map(({ sha, commit }) => ({ commit: sha, title: firstLine(commit.message) }));
}

export async function listVersionTags(token: string, repository: string) {
  const tags = await read(
    await get(`/repos/${repository}/tags?per_page=${PAGE_SIZE}`, token),
    z.array(z.object({ name: z.string(), commit: z.object({ sha: z.string() }) })),
  );
  return tags
    .filter(({ name }) => semver.valid(name))
    .map(({ name, commit }) => ({ name, commit: commit.sha }));
}

const packageFile = z.object({
  name: z.string().optional(),
  version: z.string().optional(),
  dependencies: z.record(z.string(), z.string()).optional(),
});

export async function readPackage(
  token: string,
  repository: string,
  directory: string,
  ref: string,
): Promise<z.infer<typeof packageFile> | null> {
  const path = [...directory.split('/').filter(Boolean), 'package.json']
    .map(encodeURIComponent)
    .join('/');
  const response = await call(
    `${API}/repos/${repository}/contents/${path}?ref=${encodeURIComponent(ref)}`,
    { headers: { ...HEADERS, ...bearer(token), accept: 'application/vnd.github.raw+json' } },
  );
  if (response.status === 404) return null;
  return read(response, packageFile);
}

export async function listRuns(token: string, repository: string, workflow: string) {
  const { workflow_runs } = await read(
    await get(
      `/repos/${repository}/actions/workflows/${encodeURIComponent(workflow)}/runs?per_page=30&exclude_pull_requests=true`,
      token,
    ),
    z.object({
      workflow_runs: z.array(
        z.object({
          id: z.number(),
          event: z.string(),
          status: z.string().nullable(),
          conclusion: z.string().nullable(),
          head_branch: z.string().nullable(),
          head_sha: z.string(),
          display_title: z.string(),
          html_url: z.string(),
          created_at: z.string(),
        }),
      ),
    }),
  );
  return workflow_runs;
}
