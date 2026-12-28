import { type Context, Hono } from 'hono';
import { readBody, readQuery } from '../http/request';
import { recordAction, type SessionVariables } from '../http/session';
import { runsQuery } from '../schedules/history';
import type { Services } from '../services';
import { describePastNexusRun, listNexusRuns } from './history';
import { deployNexusNow, getNexusRun, repeatNexusRun, skipNexusRun } from './schedule-runs';
import {
  createNexusSchedule,
  deleteNexusSchedule,
  describeNexusSchedule,
  getNexusSchedule,
  listNexusSchedules,
  type NexusSchedule,
  nexusScheduleRequest,
  pauseNexusSchedule,
  previewNexusSchedule,
  resumeNexusSchedule,
  updateNexusSchedule,
} from './schedules';
import { recordNexusStep } from './steps';

export function nexusScheduleRoutes(services: Services) {
  const routes = new Hono<SessionVariables>();

  const record = (
    context: Context<SessionVariables>,
    { action }: Pick<NexusSchedule, 'action'>,
    outcome: string,
  ) =>
    recordAction(services, context, {
      action: 'nexus',
      summary: `${action === 'create' ? 'Versión de Nexus' : 'Nexus'} ${outcome}`,
    });

  const onRun = (kind: 'deploy' | 'skip' | 'repeat', act: typeof deployNexusNow) =>
    routes.post(`/:id/runs/:run/${kind}`, async (context) => {
      const schedule = await getNexusSchedule(services, context.req.param('id'));
      const runId = context.req.param('run');
      await act(services, schedule, runId);
      const { version, deploymentId } = await getNexusRun(services, schedule, runId);
      await recordNexusStep(services, context.get('session').user, {
        kind,
        version,
        deploymentId,
        runId,
      });
      return context.json(await describeNexusSchedule(services, schedule.id));
    });
  onRun('deploy', deployNexusNow);
  onRun('skip', skipNexusRun);
  onRun('repeat', repeatNexusRun);

  routes.get('/', async (context) => context.json(await listNexusSchedules(services)));

  routes.get('/runs', async (context) =>
    context.json(await listNexusRuns(services, readQuery(context, runsQuery))),
  );

  routes.get('/runs/:run', async (context) =>
    context.json(await describePastNexusRun(services, context.req.param('run'))),
  );

  routes.get('/:id', async (context) =>
    context.json(await describeNexusSchedule(services, context.req.param('id'))),
  );

  routes.post('/preview', async (context) =>
    context.json(
      await previewNexusSchedule(services, await readBody(context, nexusScheduleRequest)),
    ),
  );

  routes.post('/', async (context) => {
    const request = await readBody(context, nexusScheduleRequest);
    const id = await createNexusSchedule(services, request, context.get('session').user);
    await record(context, request, 'programada');
    return context.json(await describeNexusSchedule(services, id), 201);
  });

  routes.put('/:id', async (context) => {
    const request = await readBody(context, nexusScheduleRequest);
    const schedule = await getNexusSchedule(services, context.req.param('id'));
    await updateNexusSchedule(services, schedule, request);
    await record(context, request, 'reprogramada');
    return context.json(await describeNexusSchedule(services, schedule.id));
  });

  const onSchedule = (path: string, act: typeof pauseNexusSchedule, outcome: string) =>
    routes.post(`/:id/${path}`, async (context) => {
      const schedule = await getNexusSchedule(services, context.req.param('id'));
      await act(services, schedule);
      await record(context, schedule, outcome);
      return context.json(await describeNexusSchedule(services, schedule.id));
    });
  onSchedule('pause', pauseNexusSchedule, 'pausada');
  onSchedule('resume', resumeNexusSchedule, 'reanudada');

  routes.delete('/:id', async (context) => {
    const schedule = await getNexusSchedule(services, context.req.param('id'));
    await deleteNexusSchedule(services, schedule);
    await record(context, schedule, 'desprogramada');
    return context.body(null, 204);
  });

  return routes;
}
