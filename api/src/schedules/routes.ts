import { Hono } from 'hono';
import { z } from 'zod';
import { requireRecent } from '../account/routes';
import { environmentNames } from '../db/schema';
import { Problem } from '../http/problem';
import { readBody } from '../http/request';
import { requireRole, requireStage, type SessionVariables } from '../http/session';
import { requireProConfirmation } from '../operations/routes';
import type { Services } from '../services';
import { createRule, deleteRule, listRules, ruleRequest, updateRule } from './rules';
import {
  createSchedule,
  deleteSchedule,
  describeSchedule,
  getSchedule,
  listSchedules,
  pauseSchedule,
  resumeSchedule,
  scheduleRequest,
  updateSchedule,
} from './schedules';
import { listDeployableVersions, listTargets } from './targets';

export function scheduleRoutes(services: Services) {
  const routes = new Hono<SessionVariables>();
  routes.use(requireStage(services, 'active'), requireRole('user'));

  routes.get('/', async (context) =>
    context.json(await listSchedules(services, context.get('session').userId)),
  );

  routes.get('/targets', async (context) =>
    context.json(await listTargets(services, context.get('session').userId)),
  );

  routes.get('/targets/:id/:environment', async (context) => {
    const environment = z.enum(environmentNames).safeParse(context.req.param('environment'));
    if (!environment.success) throw new Problem('notFound');
    const { userId } = context.get('session');
    return context.json(
      await listDeployableVersions(services, userId, context.req.param('id'), environment.data),
    );
  });

  routes.get('/:id', async (context) =>
    context.json(
      await describeSchedule(services, context.get('session').userId, context.req.param('id')),
    ),
  );

  routes.post('/', async (context) => {
    const session = context.get('session');
    const { confirmation, ...request } = await readBody(context, scheduleRequest);
    requireProConfirmation(services, session, request.environment, confirmation);
    return context.json(await createSchedule(services, session.userId, request), 201);
  });

  routes.put('/:id', async (context) => {
    const session = context.get('session');
    const { confirmation, ...request } = await readBody(context, scheduleRequest);
    requireProConfirmation(services, session, request.environment, confirmation);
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
    if (schedule.environment === 'pro') requireRecent(services, session);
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
  routes.use(requireStage(services, 'active'), requireRole('user'));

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
