import { type Context, Hono } from 'hono';
import { z } from 'zod';
import { requireRecent } from '../account/routes';
import { environmentNames } from '../db/schema';
import type { EnvironmentName, RuleKind } from '../domain/rules';
import { Problem } from '../http/problem';
import { readBody } from '../http/request';
import { recordAction, requireRole, requireStage, type SessionVariables } from '../http/session';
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

const ruleNames: Record<RuleKind, string> = {
  ciPassed: 'CI en verde',
  proAfterPre: 'PRO solo tras PRE',
  noProOnWeekends: 'Sin PRO en fin de semana',
};

export function scheduleRoutes(services: Services) {
  const routes = new Hono<SessionVariables>();
  routes.use(requireStage(services, 'active'), requireRole('user'));

  const recordSchedule = (
    context: Context<SessionVariables>,
    { component, environment }: { component: string; environment: EnvironmentName },
    outcome: string,
  ) =>
    recordAction(services, context, {
      action: 'schedule',
      summary: `${component} ${outcome} en ${environment.toUpperCase()}`,
    });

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
    const created = await createSchedule(services, session.userId, request);
    await recordSchedule(context, created, 'programada');
    return context.json(created, 201);
  });

  routes.put('/:id', async (context) => {
    const session = context.get('session');
    const { confirmation, ...request } = await readBody(context, scheduleRequest);
    requireProConfirmation(services, session, request.environment, confirmation);
    const schedule = await getSchedule(services, session.userId, context.req.param('id'));
    const updated = await updateSchedule(services, schedule, request);
    await recordSchedule(context, updated, 'reprogramada');
    return context.json(updated);
  });

  routes.post('/:id/pause', async (context) => {
    const { userId } = context.get('session');
    const schedule = await getSchedule(services, userId, context.req.param('id'));
    const paused = await pauseSchedule(services, schedule);
    await recordSchedule(context, paused, 'pausada');
    return context.json(paused);
  });

  routes.post('/:id/resume', async (context) => {
    const session = context.get('session');
    const schedule = await getSchedule(services, session.userId, context.req.param('id'));
    if (schedule.environment === 'pro') requireRecent(services, session);
    const resumed = await resumeSchedule(services, schedule);
    await recordSchedule(context, resumed, 'reanudada');
    return context.json(resumed);
  });

  routes.delete('/:id', async (context) => {
    const { userId } = context.get('session');
    const id = context.req.param('id');
    const described = await describeSchedule(services, userId, id);
    await deleteSchedule(services, await getSchedule(services, userId, id));
    await recordSchedule(context, described, 'desprogramada');
    return context.body(null, 204);
  });

  return routes;
}

export function ruleRoutes(services: Services) {
  const routes = new Hono<SessionVariables>();
  routes.use(requireStage(services, 'active'), requireRole('user'));

  const recordRule = (
    context: Context<SessionVariables>,
    kind: RuleKind,
    outcome: 'añadida' | 'cambiada' | 'eliminada',
  ) =>
    recordAction(services, context, {
      action: 'rule',
      summary: `Regla ${outcome}: ${ruleNames[kind]}`,
    });

  routes.get('/', async (context) =>
    context.json(await listRules(services, context.get('session').userId)),
  );

  routes.post('/', async (context) => {
    const request = await readBody(context, ruleRequest);
    const { userId } = context.get('session');
    const created = await createRule(services, userId, request);
    await recordRule(context, request.kind, 'añadida');
    return context.json(created, 201);
  });

  routes.put('/:id', async (context) => {
    const request = await readBody(context, ruleRequest);
    await updateRule(services, context.get('session').userId, context.req.param('id'), request);
    await recordRule(context, request.kind, 'cambiada');
    return context.body(null, 204);
  });

  routes.delete('/:id', async (context) => {
    const { userId } = context.get('session');
    const { kind } = await deleteRule(services, userId, context.req.param('id'));
    await recordRule(context, kind, 'eliminada');
    return context.body(null, 204);
  });

  return routes;
}
