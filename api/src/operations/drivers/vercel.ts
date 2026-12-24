import { z } from 'zod';
import { vercelAccess } from '../../connections/access';
import { moveTo } from '../../domain/stages';
import { Problem } from '../../http/problem';
import { bearer, call, read, rejection } from '../../providers/request';
import { verifySite } from '../verify';
import { type Driver, logLines, type Operation, type Progress, type Task } from './driver';

type Access = Awaited<ReturnType<typeof vercelAccess>>;

const deployment = z.object({
  id: z.string(),
  readyState: z.string(),
  inspectorUrl: z.string().nullish(),
  errorMessage: z.string().nullish(),
});
const project = z.object({
  name: z.string(),
  autoAssignCustomDomains: z.boolean().optional(),
  targets: z.object({ production: z.object({ id: z.string() }).nullish() }).nullish(),
  lastAliasRequest: z.object({ toDeploymentId: z.string(), jobStatus: z.string() }).nullish(),
});

export const vercelStages = ({ method, environment }: Pick<Operation, 'method' | 'environment'>) =>
  method === 'instant'
    ? ['domain', 'verify']
    : environment === 'pro'
      ? ['build', 'domain', 'verify']
      : ['build', 'verify'];

export const vercelDriver: Driver = {
  async launch(task) {
    const { component, environment, operation } = task;
    const access = await accessTo(task);
    const projectId = projectOf(task);
    if (operation.method === 'instant') {
      const response = await request(
        access,
        `/v1/projects/${projectId}/rollback/${operation.targetId}`,
        'POST',
      );
      if (response.status === 402) throw new Problem('providerRejected', { reason: 'plan' });
      if (response.status === 409) throw new Problem('deploymentInProgress');
      if (!response.ok) throw rejection(response);
      return { externalId: operation.targetId, url: null };
    }

    const { name } = await readProject(access, projectId);
    const [org, repo] = component.repository.split('/');
    const source =
      operation.method === 'promote'
        ? { deploymentId: operation.targetId }
        : {
            gitSource: {
              type: 'github',
              org,
              repo,
              ref: environment.branch ?? operation.commit,
              sha: operation.commit,
            },
          };
    const response = await request(
      access,
      '/v13/deployments?forceNew=1&skipAutoDetectionConfirmation=1',
      'POST',
      {
        name,
        project: projectId,
        ...(operation.environment === 'pro' && { target: 'production' }),
        ...source,
      },
    );
    if (response.status === 400 || response.status === 404) {
      throw new Problem('providerRejected', { reason: 'version' });
    }
    const created = await read(response, deployment);
    return { externalId: created.id, url: created.inspectorUrl ?? null };
  },

  async follow(task) {
    const { services, environment, operation } = task;
    const now = services.now();
    const access = await accessTo(task);
    const at = (current: string, outcome: Progress['outcome'], more: Partial<Progress> = {}) => ({
      outcome,
      stages: moveTo(operation.stages, current, outcome, now),
      ...more,
    });

    let switchRequested = operation.switchRequested;
    if (operation.method !== 'instant') {
      const built = await read(
        await request(access, `/v13/deployments/${operation.externalId}`),
        deployment,
      );
      const url = built.inspectorUrl ?? operation.url;
      if (built.readyState === 'CANCELED') return at('build', 'cancelled', { url });
      if (built.readyState === 'ERROR' || built.readyState === 'BLOCKED') {
        return at('build', 'failed', { url, failure: built.errorMessage ?? 'build' });
      }
      if (built.readyState !== 'READY') return at('build', 'running', { url });
    }

    if (operation.environment === 'pro') {
      const projectId = projectOf(task);
      const current = await readProject(access, projectId);
      const job =
        current.lastAliasRequest?.toDeploymentId === operation.externalId
          ? current.lastAliasRequest?.jobStatus
          : undefined;
      if (current.targets?.production?.id !== operation.externalId) {
        const switching = operation.method === 'instant' || switchRequested;
        if (switching && (job === 'failed' || job === 'skipped')) {
          return at('domain', 'failed', { failure: 'domain' });
        }
        if (!switching && current.autoAssignCustomDomains === false) {
          const promoted = await request(
            access,
            `/v10/projects/${projectId}/promote/${operation.externalId}`,
            'POST',
          );
          if (!promoted.ok && promoted.status !== 409) throw rejection(promoted);
          switchRequested = true;
        }
        return at('domain', 'running', { switchRequested });
      }
    }

    const verify = operation.stages.find(({ id }) => id === 'verify');
    const outcome = await verifySite(environment.url, verify, now);
    return at('verify', outcome, outcome === 'failed' ? { failure: 'verify' } : {});
  },

  async log(task) {
    const { operation } = task;
    if (operation.method === 'instant' || !operation.externalId) return null;
    const response = await request(
      await accessTo(task),
      `/v3/deployments/${operation.externalId}/events?builds=1&direction=backward&limit=300`,
    );
    const event = z.object({
      text: z.string().optional(),
      payload: z.object({ text: z.string().optional() }).optional(),
    });
    const events = await read(response, z.array(event));
    return logLines(
      events
        .reverse()
        .map(({ text, payload }) => text ?? payload?.text ?? '')
        .filter(Boolean),
    );
  },

  async cancel(task) {
    const { operation } = task;
    const building = operation.stages.some(
      ({ id, status }) => id === 'build' && status === 'running',
    );
    if (!building) throw new Problem('alreadyDone');
    const response = await request(
      await accessTo(task),
      `/v12/deployments/${operation.externalId}/cancel`,
      'PATCH',
    );
    if (!response.ok) throw rejection(response);
  },
};

export async function setVercelAutoDeploy(task: Pick<Task, 'services' | 'component'>, on: boolean) {
  const response = await request(await accessTo(task), `/v9/projects/${projectOf(task)}`, 'PATCH', {
    autoAssignCustomDomains: on,
  });
  if (!response.ok) throw rejection(response);
}

const accessTo = ({ services, component }: Pick<Task, 'services' | 'component'>) =>
  vercelAccess(services, component.userId);

function projectOf({ component }: Pick<Task, 'component'>) {
  if (!component.externalId) throw new Problem('notSupported', { reason: 'project' });
  return encodeURIComponent(component.externalId);
}

const readProject = async (access: Access, id: string) =>
  read(await request(access, `/v9/projects/${id}?rollbackInfo=true`), project);

function request({ token, teamId }: Access, path: string, method = 'GET', body?: object) {
  const url = new URL(path, 'https://api.vercel.com');
  if (teamId) url.searchParams.set('teamId', teamId);
  return call(url.href, {
    method,
    headers: { ...bearer(token), ...(body && { 'content-type': 'application/json' }) },
    ...(body && { body: JSON.stringify(body) }),
  });
}
