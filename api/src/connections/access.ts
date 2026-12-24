import { Problem } from '../http/problem';
import { readIntegration, requireIntegration } from '../integrations/settings';
import * as github from '../providers/github';
import * as vercel from '../providers/vercel';
import type { Services } from '../services';
import { getConnection } from './connections';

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
