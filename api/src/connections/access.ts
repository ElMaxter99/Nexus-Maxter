import { z } from 'zod';
import { Problem } from '../http/problem';
import { readIntegration, requireIntegration } from '../integrations/settings';
import * as github from '../providers/github';
import * as vercel from '../providers/vercel';
import type { Services } from '../services';
import { getConnection } from './connections';

export const repositoryName = z.string().regex(/^[\w-]{1,39}\/(?!\.{1,2}$)[\w.-]{1,100}$/);

export async function repositoryToken(
  services: Services,
  userId: string,
  repository: string,
  permissions: github.Permissions,
): Promise<string> {
  const [owner = '', name = ''] = repository.split('/');
  const { credential } = await getConnection(services, userId, 'github');
  const installation = credential.installations.find(
    ({ account }) => account.toLowerCase() === owner.toLowerCase(),
  );
  if (!installation) throw new Problem('providerRejected', { reason: 'permissions' });
  const app = await requireIntegration(services, 'github');
  const access = { permissions, repositories: [name] };
  const token = await github.installationToken(app, installation, access, services.now());
  if (!token) throw new Problem('providerRejected', { reason: 'permissions' });
  return token;
}

export async function vercelAccess(services: Services, userId: string) {
  const { credential } = await getConnection(services, userId, 'vercel');
  const integration = await readIntegration(services, 'vercel');
  const token = await vercel.accessToken(integration, credential);
  return { token, teamId: credential.teamId };
}

export async function renderAccess(services: Services, userId: string) {
  return (await getConnection(services, userId, 'render')).credential;
}

export async function listRepositories(services: Services, userId: string) {
  const found = await readRepositories(
    services,
    userId,
    { metadata: 'read' },
    (_, repositories) => repositories,
  );
  return found.toSorted((a, b) => a.name.localeCompare(b.name));
}

export async function readRepositories<Found>(
  services: Services,
  userId: string,
  permissions: github.Permissions,
  work: (token: string, repositories: github.Repository[]) => Found[] | Promise<Found[]>,
): Promise<Found[]> {
  const { credential } = await getConnection(services, userId, 'github');
  const app = await requireIntegration(services, 'github');
  const found = await Promise.all(
    credential.installations.map(async (installation) => {
      const token = await github.installationToken(
        app,
        installation,
        { permissions },
        services.now(),
      );
      return token ? work(token, await github.listRepositories(token)) : [];
    }),
  );
  return found.flat();
}

export async function describeRepository(services: Services, userId: string, repository: string) {
  const permissions: github.Permissions = { contents: 'read', actions: 'read' };
  const token = await repositoryToken(services, userId, repository, permissions);
  const [details, branches, workflows] = await Promise.all([
    github.readRepository(token, repository),
    github.listBranches(token, repository),
    github.listWorkflows(token, repository),
  ]);
  return { ...details, branches, workflows };
}
