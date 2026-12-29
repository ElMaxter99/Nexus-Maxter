import { z } from 'zod';
import { versionIn } from '../domain/nexus-versions';
import type { StageStatus } from '../domain/stages';
import { Problem } from '../http/problem';
import { outcomeOf, stageStatus } from '../operations/drivers/actions';
import { request } from '../providers/github';
import { read, rejection } from '../providers/request';
import { BRANCH, WORKFLOW } from './access';

type Access = { token: string; repository: string };

const run = z.object({
  id: z.number(),
  path: z.string(),
  display_title: z.string(),
  status: z.string().nullable(),
  conclusion: z.string().nullable(),
  html_url: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
});
const jobPage = z.object({
  jobs: z.array(
    z.object({
      name: z.string(),
      status: z.string(),
      conclusion: z.string().nullable(),
      steps: z
        .array(
          z.object({ name: z.string(), status: z.string(), conclusion: z.string().nullable() }),
        )
        .optional(),
    }),
  ),
});

const TOKEN_CHECK = 'Comprobar el token de Cloudflare';
const RETURN = 'Volver a la versión anterior';

/** Each phase gathers the steps of the workflow whose name starts like this. */
const phases = {
  check: ['Comprobar el token de Cloudflare', 'Comprobar la versión', 'Comprobar la CI'],
  prepare: ['Preparar Nexus'],
  database: ['Actualizar la base de datos'],
  publish: ['Publicar'],
  verify: ['Comprobar que responde'],
} as const;

export const phaseNames: Record<Phase['name'], string> = {
  check: 'Comprobar',
  prepare: 'Preparar',
  database: 'Base de datos',
  publish: 'Publicar',
  verify: 'Comprobar que responde',
};

export const failedPhase = (phases: Phase[]) => {
  const failed = phases.find(({ status }) => status === 'failed');
  return failed ? phaseNames[failed.name] : 'Desplegar';
};

export type Phase = { name: keyof typeof phases; status: StageStatus };

export async function listDeployments({ token, repository }: Access, limit = 50) {
  const { workflow_runs } = await read(
    await request(
      token,
      'GET',
      `/repos/${repository}/actions/workflows/${WORKFLOW}/runs?event=workflow_dispatch&per_page=${limit}`,
    ),
    z.object({ workflow_runs: z.array(run) }),
  );
  return workflow_runs.map((found) => ({
    id: String(found.id),
    version: versionIn(found.display_title),
    outcome: outcomeOf(found),
    startedAt: found.created_at,
    finishedAt: found.updated_at,
  }));
}

export type Deployments = Awaited<ReturnType<typeof listDeployments>>;

export async function launchDeployment({ token, repository }: Access, version: string) {
  const response = await request(
    token,
    'POST',
    `/repos/${repository}/actions/workflows/${WORKFLOW}/dispatches`,
    { ref: BRANCH, inputs: { version }, return_run_details: true },
  );
  if (response.status === 404 || response.status === 422) {
    throw new Problem('providerRejected', { reason: 'workflow' });
  }
  const { workflow_run_id } = await read(response, z.object({ workflow_run_id: z.number() }));
  return String(workflow_run_id);
}

export async function readDeployment({ token, repository }: Access, id: string) {
  const path = `/repos/${repository}/actions/runs/${id}`;
  const [response, { jobs }] = await Promise.all([
    request(token, 'GET', path),
    request(token, 'GET', `${path}/jobs?per_page=10`).then((jobs) =>
      jobs.status === 404 ? { jobs: [] } : read(jobs, jobPage),
    ),
  ]);
  if (response.status === 404) throw new Problem('notFound');
  if (!response.ok) throw rejection(response);
  const found = await read(response, run);
  if (!found.path.includes(`/${WORKFLOW}`)) throw new Problem('notFound');
  const job = jobs.find(({ name }) => name === 'deploy');
  const steps = (job?.steps ?? []).map(({ name, status, conclusion }) => ({
    name,
    status: stageStatus(status, conclusion),
  }));
  const statusOf = (name: string) => steps.find((step) => step.name === name)?.status;
  return {
    id,
    version: versionIn(found.display_title),
    status: found.status === 'completed' ? outcomeOf(job ?? found) : ('running' as const),
    phases: phasesOf(steps),
    reason: statusOf(TOKEN_CHECK) === 'failed' ? ('token' as const) : null,
    returned: statusOf(RETURN) === 'succeeded',
    startedAt: found.created_at,
    finishedAt: found.status === 'completed' ? found.updated_at : null,
    url: found.html_url,
  };
}

export function phasesOf(steps: { name: string; status: StageStatus }[]): Phase[] {
  return Object.entries(phases).map(([name, prefixes]) => {
    const own = steps.filter((step) => prefixes.some((prefix) => step.name.startsWith(prefix)));
    return { name: name as Phase['name'], status: together(own.map(({ status }) => status)) };
  });
}

function together(statuses: StageStatus[]): StageStatus {
  if (statuses.includes('failed')) return 'failed';
  if (statuses.length === 0 || statuses.every((status) => status === 'waiting')) return 'waiting';
  if (statuses.some((status) => status === 'waiting' || status === 'running')) return 'running';
  return statuses.includes('succeeded') ? 'succeeded' : 'skipped';
}
