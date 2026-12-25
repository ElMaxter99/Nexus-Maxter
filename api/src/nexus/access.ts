import { Problem } from '../http/problem';
import { readIntegration } from '../integrations/settings';
import {
  installationToken,
  installationUrl,
  type Permissions,
  repositoryInstallation,
} from '../providers/github';
import type { Services } from '../services';

export const OFFICIAL_REPOSITORY = 'ElMaxter99/Nexus-Maxter';
export const BRANCH = 'master';
export const WORKFLOW = 'deploy.yml';

export type Obstacle = 'repository' | 'integration' | 'access';

export const isOfficial = ({ release }: Services) =>
  release.repository?.toLowerCase() === OFFICIAL_REPOSITORY.toLowerCase();

/** The superadmin has no connections, so this is the app of the installation acting by itself. */
export async function findAccess(
  services: Services,
  permissions: Permissions,
): Promise<{ repository: string; token: string } | { obstacle: Obstacle; accessUrl?: string }> {
  const { repository } = services.release;
  if (!repository) return { obstacle: 'repository' };
  const app = await readIntegration(services, 'github');
  if (!app) return { obstacle: 'integration' };
  const id = await repositoryInstallation(app, repository, services.now());
  const [, name = ''] = repository.split('/');
  const token =
    id &&
    (await installationToken(app, { id }, { permissions, repositories: [name] }, services.now()));
  return token ? { repository, token } : { obstacle: 'access', accessUrl: installationUrl(app) };
}

export async function requireAccess(services: Services, permissions: Permissions) {
  const access = await findAccess(services, permissions);
  if ('obstacle' in access) throw new Problem('repositoryNotReady', { reason: access.obstacle });
  return access;
}
