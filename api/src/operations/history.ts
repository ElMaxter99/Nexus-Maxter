import { listVersions } from '../domain/versions';
import type { Services } from '../services';
import { type EnvironmentName, getEnvironment, listReleases } from './components';

/** What has been deployed to an environment, with how to go back to each version. */
export async function listDeployed(
  services: Services,
  userId: string,
  componentId: string,
  name: EnvironmentName,
) {
  const { component, environment } = await getEnvironment(services, userId, componentId, name);
  const releases = await listReleases(services, environment);
  return listVersions(component.target, releases, environment.deployedCommit, services.now());
}
