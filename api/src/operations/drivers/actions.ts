import { z } from 'zod';
import { repositoryToken } from '../../connections/access';
import type { Outcome, Stage, StageStatus } from '../../domain/stages';
import { Problem } from '../../http/problem';
import { readRepository } from '../../providers/github';
import { read, rejection } from '../../providers/request';
import { repositoryRequest } from '../github';
import { type Driver, logLines, type Task } from './driver';

const run = z.object({
  id: z.number(),
  status: z.string().nullable(),
  conclusion: z.string().nullable(),
  run_attempt: z.number(),
  html_url: z.string(),
});

const timed = {
  name: z.string(),
  status: z.string(),
  conclusion: z.string().nullable(),
  started_at: z.string().nullish(),
  completed_at: z.string().nullish(),
};
const step = z.object(timed);
const jobPage = z.object({
  jobs: z.array(z.object({ id: z.number(), ...timed, steps: z.array(step).optional() })),
});

export const actionsDriver: Driver = {
  async launch({ services, component, environment, operation }) {
    const { workflow, workflowInput } = environment;
    if (!workflow || !workflowInput) throw new Problem('notSupported', { reason: 'workflow' });
    const token = await repositoryToken(services, component.userId, component.repository, {
      actions: 'write',
    });
    const { defaultBranch } = await readRepository(token, component.repository);
    const accepted = environment.workflowAccepts === 'tag' ? operation.version : operation.commit;
    const response = await repositoryRequest(
      token,
      component.repository,
      `/actions/workflows/${encodeURIComponent(workflow)}/dispatches`,
      {
        ref: defaultBranch,
        inputs: { [workflowInput]: accepted },
        return_run_details: true,
      },
    );
    if (response.status === 404 || response.status === 422) {
      throw new Problem('providerRejected', { reason: 'workflow' });
    }
    const started = await read(
      response,
      z.object({ workflow_run_id: z.number(), html_url: z.string() }),
    );
    return { externalId: String(started.workflow_run_id), url: started.html_url };
  },

  async retry(task, previous) {
    if (!previous.externalId) return actionsDriver.launch(task);
    const token = await tokenFor(task, 'write');
    const path = `/actions/runs/${previous.externalId}`;
    const { repository } = task.component;
    const current = await read(await repositoryRequest(token, repository, path), run);
    const response = await repositoryRequest(token, repository, `${path}/rerun-failed-jobs`, {});
    if (!response.ok) throw rejection(response);
    return {
      externalId: previous.externalId,
      url: current.html_url,
      attempt: current.run_attempt + 1,
    };
  },

  async follow(task) {
    const { component, operation } = task;
    const token = await tokenFor(task, 'read');
    const path = `/actions/runs/${operation.externalId}`;
    const [current, { jobs }] = await Promise.all([
      repositoryRequest(token, component.repository, path).then((response) => read(response, run)),
      repositoryRequest(token, component.repository, `${path}/jobs?per_page=100`).then((response) =>
        read(response, jobPage),
      ),
    ]);
    if (current.run_attempt < operation.attempt) {
      return { outcome: 'running', stages: operation.stages };
    }
    const stages = jobs.map(
      ({ id, steps = [], ...job }): Stage => ({
        id: String(id),
        ...describe(job),
        steps: steps.map(describe),
      }),
    );
    return { outcome: outcomeOf(current), stages, url: current.html_url };
  },

  async log(task, stageId) {
    const { component, operation } = task;
    const stage =
      operation.stages.find(({ id }) => id === stageId) ??
      operation.stages.find(({ status }) => status === 'failed') ??
      operation.stages.findLast(({ finishedAt }) => finishedAt);
    if (!stage?.finishedAt) return null;
    const token = await tokenFor(task, 'read');
    const response = await repositoryRequest(
      token,
      component.repository,
      `/actions/jobs/${stage.id}/logs`,
    );
    const location = response.headers.get('location');
    if (response.status === 404 || response.status === 410 || !location) return null;
    const file = await fetch(location, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (!file?.ok) return null;
    return logLines(readable(await file.text()));
  },

  async cancel(task) {
    const token = await tokenFor(task, 'write');
    const { component, operation } = task;
    const response = await repositoryRequest(
      token,
      component.repository,
      `/actions/runs/${operation.externalId}/cancel`,
      {},
    );
    if (response.status === 409) throw new Problem('alreadyDone');
    if (!response.ok) throw rejection(response);
  },
};

const tokenFor = ({ services, component }: Task, actions: 'read' | 'write') =>
  repositoryToken(services, component.userId, component.repository, { actions });

function describe({ name, status, conclusion, started_at, completed_at }: z.infer<typeof step>) {
  return {
    name,
    status: stageStatus(status, conclusion),
    startedAt: started_at ?? null,
    finishedAt: completed_at ?? null,
  };
}

export function stageStatus(status: string, conclusion: string | null): StageStatus {
  if (status === 'in_progress') return 'running';
  if (status !== 'completed') return 'waiting';
  if (conclusion === 'success' || conclusion === 'neutral') return 'succeeded';
  return conclusion === 'skipped' || conclusion === 'cancelled' ? 'skipped' : 'failed';
}

export function outcomeOf({
  status,
  conclusion,
}: Pick<z.infer<typeof run>, 'status' | 'conclusion'>): Outcome {
  if (status !== 'completed') return 'running';
  if (conclusion === 'success' || conclusion === 'neutral') return 'succeeded';
  return conclusion === 'cancelled' || conclusion === 'skipped' ? 'cancelled' : 'failed';
}

const TIMESTAMP = /^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z /;
const ESCAPES = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, 'g');

const readable = (log: string) =>
  log
    .trimEnd()
    .split(/\r?\n/)
    .slice(-2_000)
    .map((line) => line.replace(TIMESTAMP, '').replace(ESCAPES, ''))
    .filter((line) => line && !line.startsWith('##[endgroup]'))
    .map((line) => line.replace(/^##\[(?:group|error|warning|command)\]/, ''));
