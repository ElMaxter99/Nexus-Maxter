import { Hono } from 'hono';
import { requireRecent } from '../account/routes';
import type { Session } from '../auth/sessions';
import type { EnvironmentName } from '../domain/rules';
import { readBody } from '../http/request';
import { requireStage, type SessionVariables } from '../http/session';
import type { Services } from '../services';
import { createRule, deleteRule, listRules, ruleRequest, updateRule } from './rules';
import {
  createSchedule,
  deleteSchedule,
  getSchedule,
  listSchedules,
  pauseSchedule,
  resumeSchedule,
  scheduleRequest,
  updateSchedule,
} from './schedules';

export function scheduleRoutes(services: Services) {
  const routes = new Hono<SessionVariables>();
  routes.use(requireStage(services, 'active'));

  function confirmPro(session: Session, environment: EnvironmentName) {
    if (environment === 'pro') requireRecent(services, session);
  }

  routes.get('/', async (context) =>
    context.json(await listSchedules(services, context.get('session').userId)),
  );

  routes.post('/', async (context) => {
    const session = context.get('session');
    const request = await readBody(context, scheduleRequest);
    confirmPro(session, request.environment);
    return context.json(await createSchedule(services, session.userId, request), 201);
  });

  routes.put('/:id', async (context) => {
    const session = context.get('session');
    const request = await readBody(context, scheduleRequest);
    confirmPro(session, request.environment);
    const schedule = await getSchedule(services, session.userId, context.req.param('id'));
    return context.json(await updateSchedule(services, schedule, request));
  });

  routes.post('/:id/pause', async (context) => {
    const { userId } = context.get('session');
    const schedule = await getSchedule(services, userId, context.req.param('id'));
    return context.json(await pauseSchedule(services, schedule));
  });

  routes.post('/:id/resume', async (context) => {
    const session = context.get('session');
    const schedule = await getSchedule(services, session.userId, context.req.param('id'));
    confirmPro(session, schedule.environment);
    return context.json(await resumeSchedule(services, schedule));
  });

  routes.delete('/:id', async (context) => {
    const { userId } = context.get('session');
    await deleteSchedule(services, await getSchedule(services, userId, context.req.param('id')));
    return context.body(null, 204);
  });

  return routes;
}

export function ruleRoutes(services: Services) {
  const routes = new Hono<SessionVariables>();
  routes.use(requireStage(services, 'active'));

  routes.get('/', async (context) =>
    context.json(await listRules(services, context.get('session').userId)),
  );

  routes.post('/', async (context) => {
    const request = await readBody(context, ruleRequest);
    const { userId } = context.get('session');
    return context.json(await createRule(services, userId, request), 201);
  });

  routes.put('/:id', async (context) => {
    const request = await readBody(context, ruleRequest);
    await updateRule(services, context.get('session').userId, context.req.param('id'), request);
    return context.body(null, 204);
  });

  routes.delete('/:id', async (context) => {
    await deleteRule(services, context.get('session').userId, context.req.param('id'));
    return context.body(null, 204);
  });

  return routes;
}
