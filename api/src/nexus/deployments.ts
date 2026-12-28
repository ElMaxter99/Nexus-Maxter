import { markActivityFailed } from '../audit/activity';
import { isNewer, isReversible } from '../domain/nexus-versions';
import { Problem } from '../http/problem';
import type { Services } from '../services';
import { isOfficial, requireAccess } from './access';
import { listReleases } from './releases';
import { launchDeployment, listDeployments, readDeployment } from './runs';
import { previousTo } from './status';

export async function deployVersion(services: Services, version: string) {
  const access = await requireAccess(services, { actions: 'write', contents: 'read' });
  const installed = services.release.version;
  const [deployments, { releases }] = await Promise.all([
    listDeployments(access),
    listReleases(access.token),
  ]);
  if (deployments.some(({ outcome }) => outcome === 'running')) {
    throw new Problem('deploymentInProgress');
  }
  const release = releases.find((found) => found.version === version);
  const allowed = isNewer(version, installed)
    ? release && (release.definitive || isOfficial(services))
    : previousTo(installed, deployments)?.version === version;
  if (!allowed) throw new Problem('notSupported', { reason: 'version' });
  return launchDeployment(access, version);
}

/** For a version that has just been created, which the list of releases may not have yet. */
export async function launchVersion(services: Services, version: string) {
  const access = await requireAccess(services, { actions: 'write', contents: 'read' });
  const deployments = await listDeployments(access);
  if (deployments.some(({ outcome }) => outcome === 'running')) {
    throw new Problem('deploymentInProgress');
  }
  return launchDeployment(access, version);
}

export async function followDeployment(services: Services, id: string) {
  const access = await requireAccess(services, { actions: 'read' });
  const [current, deployments] = await Promise.all([
    readDeployment(access, id),
    listDeployments(access),
  ]);
  if (current.status === 'failed') await markActivityFailed(services, activityId(id));
  const position = deployments.findIndex((run) => run.id === id);
  const replaced = deployments
    .slice(position + 1)
    .find(({ outcome, version }) => outcome === 'succeeded' && version);
  const running = services.release.version;
  const from = replaced?.version ?? (running === current.version ? null : running);
  return {
    ...current,
    from,
    reversible: !!from && !!current.version && isReversible(from, current.version),
  };
}

export const activityId = (run: string) => `nexus-${run}`;
