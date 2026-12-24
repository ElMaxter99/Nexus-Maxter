import { z } from 'zod';
import { renderAccess } from '../../connections/access';
import { moveTo } from '../../domain/stages';
import { Problem } from '../../http/problem';
import { bearer, call, read, rejection } from '../../providers/request';
import { pauseAutoDeploy } from '../auto-deploy';
import { verifySite } from '../verify';
import { type Driver, logLines, type Progress, type Task } from './driver';

const deploy = z.object({
  id: z.string(),
  status: z.string(),
  createdAt: z.string(),
  startedAt: z.string().nullish(),
  finishedAt: z.string().nullish(),
  commit: z.object({ id: z.string() }).nullish(),
});
const service = z.object({
  ownerId: z.string(),
  dashboardUrl: z.string().optional(),
  autoDeployTrigger: z.string().optional(),
  autoDeploy: z.string().optional(),
  serviceDetails: z.object({ plan: z.string().optional() }).optional(),
});

const BUILDING = ['created', 'queued', 'build_in_progress'];
const STARTING = ['pre_deploy_in_progress', 'update_in_progress'];
const CLOCK_DRIFT_MS = 60_000;

export const renderStages = ({ method }: { method: string }) =>
  method === 'instant' ? ['start', 'verify'] : ['build', 'start', 'verify'];

export const renderDriver: Driver = {
  async launch(task) {
    const { operation } = task;
    const token = await tokenFor(task);
    const { dashboardUrl } = await readRenderService(token, serviceOf(task));
    if (operation.kind === 'rollback') await pauseAutoDeploy(task);

    const response =
      operation.method === 'instant'
        ? await request(token, `${serviceOf(task)}/rollback`, 'POST', {
            deployId: operation.targetId,
          })
        : await request(token, `${serviceOf(task)}/deploys`, 'POST', {
            commitId: operation.commit,
          });
    if (response.status === 409) throw new Problem('deploymentInProgress');
    if (response.status === 400 || response.status === 404) {
      throw new Problem('providerRejected', { reason: 'version' });
    }
    if (!response.ok) throw rejection(response);
    const created = deploy.safeParse(await response.json().catch(() => undefined)).data;
    const url = dashboardUrl && created ? `${dashboardUrl}/deploys/${created.id}` : dashboardUrl;
    return { externalId: created?.id ?? null, url: url ?? null };
  },

  async follow(task) {
    const { services, environment, operation } = task;
    const now = services.now();
    const token = await tokenFor(task);
    const externalId = operation.externalId ?? (await findQueuedDeploy(token, task));
    if (!externalId) return { outcome: 'running', stages: operation.stages };

    const { status } = await read(
      await request(token, `${serviceOf(task)}/deploys/${encodeURIComponent(externalId)}`),
      deploy,
    );
    const first = operation.stages[0]?.id ?? 'start';
    const at = (current: string, outcome: Progress['outcome'], failure?: string): Progress => ({
      externalId,
      outcome,
      stages: moveTo(operation.stages, current, outcome, now),
      ...(failure && { failure }),
    });
    const active = operation.stages.find((stage) => stage.status === 'running')?.id ?? first;
    if (BUILDING.includes(status)) return at(first, 'running');
    if (STARTING.includes(status)) return at('start', 'running');
    if (status === 'canceled') return at(active, 'cancelled');
    if (status === 'build_failed') return at(first, 'failed', 'build');
    if (status.endsWith('_failed')) return at('start', 'failed', 'start');
    if (status === 'deactivated') return at('verify', 'succeeded');
    const verify = operation.stages.find(({ id }) => id === 'verify');
    const outcome = await verifySite(environment.url, verify, now);
    return at('verify', outcome, outcome === 'failed' ? 'verify' : undefined);
  },

  async log(task) {
    const token = await tokenFor(task);
    const { ownerId } = await readRenderService(token, serviceOf(task));
    const query = new URLSearchParams({
      ownerId,
      resource: task.component.externalId ?? '',
      startTime: task.operation.createdAt.toISOString(),
      endTime: (task.operation.finishedAt ?? task.services.now()).toISOString(),
      direction: 'backward',
      limit: '100',
    });
    const { logs } = await read(
      await call(`https://api.render.com/v1/logs?${query}`, { headers: bearer(token) }),
      z.object({ logs: z.array(z.object({ message: z.string() })) }),
    );
    return logLines(logs.reverse().map(({ message }) => message));
  },

  async cancel(task) {
    const { operation } = task;
    if (!operation.externalId) throw new Problem('alreadyDone');
    const response = await request(
      await tokenFor(task),
      `${serviceOf(task)}/deploys/${encodeURIComponent(operation.externalId)}/cancel`,
      'POST',
    );
    if (response.status === 400) throw new Problem('alreadyDone');
    if (!response.ok) throw rejection(response);
  },
};

async function findQueuedDeploy(token: string, task: Task): Promise<string | null> {
  const found = await read(
    await request(token, `${serviceOf(task)}/deploys?limit=20`),
    z.array(z.object({ deploy })),
  );
  const since = task.operation.createdAt.getTime() - CLOCK_DRIFT_MS;
  const match = found.find(
    ({ deploy: candidate }) =>
      candidate.commit?.id === task.operation.commit && Date.parse(candidate.createdAt) >= since,
  );
  return match?.deploy.id ?? null;
}

export async function renderPlan(task: Pick<Task, 'services' | 'component'>) {
  const found = await readRenderService(await tokenFor(task), serviceOf(task));
  return found.serviceDetails?.plan ?? null;
}

export async function readRenderTrigger(task: Pick<Task, 'services' | 'component'>) {
  const found = await readRenderService(await tokenFor(task), serviceOf(task));
  return found.autoDeployTrigger ?? (found.autoDeploy === 'no' ? 'off' : 'commit');
}

export async function setRenderTrigger(
  task: Pick<Task, 'services' | 'component'>,
  autoDeployTrigger: string,
) {
  const response = await request(await tokenFor(task), serviceOf(task), 'PATCH', {
    autoDeployTrigger,
  });
  if (!response.ok) throw rejection(response);
}

const tokenFor = async ({ services, component }: Pick<Task, 'services' | 'component'>) =>
  (await renderAccess(services, component.userId)).token;

function serviceOf({ component }: Pick<Task, 'component'>) {
  if (!component.externalId) throw new Problem('notSupported', { reason: 'project' });
  return encodeURIComponent(component.externalId);
}

const readRenderService = async (token: string, id: string) =>
  read(await request(token, id), service);

const request = (token: string, path: string, method = 'GET', body?: object) =>
  call(`https://api.render.com/v1/services/${path}`, {
    method,
    headers: { ...bearer(token), ...(body && { 'content-type': 'application/json' }) },
    ...(body && { body: JSON.stringify(body) }),
  });
