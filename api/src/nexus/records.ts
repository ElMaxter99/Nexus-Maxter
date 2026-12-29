import { type Actor, recordActivity } from '../audit/activity';
import type { Services } from '../services';
import { activityId } from './deployments';
import { nextLook } from './launches';
import { recordNexusStep } from './steps';

/** Who asked for it, although it may happen when nobody is around. */
export type Requester = Actor & { username: string };

const authorOf = ({ userId, username }: Requester) => ({ id: userId, username });

export async function recordCreation(services: Services, requester: Requester, version: string) {
  await recordNexusStep(services, authorOf(requester), { kind: 'create', version });
  await recordActivity(services, requester, {
    action: 'nexus',
    summary: `Nexus ${version} creada`,
  });
}

export async function recordLaunch(
  services: Services,
  requester: Requester,
  version: string,
  id: string,
) {
  await recordNexusStep(services, authorOf(requester), {
    kind: 'deploy',
    version,
    deploymentId: id,
    followAt: nextLook(services),
  });
  await recordActivity(services, requester, {
    action: 'nexus',
    summary: `Despliegue de Nexus ${version}`,
    change: { before: services.release.version, after: version },
    operationId: activityId(id),
  });
}
