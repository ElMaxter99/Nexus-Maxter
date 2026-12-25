import { type Context, Hono } from 'hono';
import semver from 'semver';
import { z } from 'zod';
import { requireRecent } from '../account/routes';
import { labelOf } from '../alerts/describe';
import { describeRefusal } from '../audit/deployments';
import type { Session } from '../auth/sessions';
import { environmentNames } from '../db/schema';
import { Problem } from '../http/problem';
import { readBody } from '../http/request';
import {
  describeClient,
  recordAction,
  requireRecentIdentity,
  requireRole,
  requireStage,
  type SessionVariables,
} from '../http/session';
import type { Services } from '../services';
import { findPause, resumeAutoDeploy } from './auto-deploy';
import { listCandidates } from './candidates';
import { type EnvironmentName, getComponent } from './components';
import { type HistoryQuery, readHistory, readVersion } from './history';
import { describeOperation, visible } from './journey';
import { withNumbers } from './numbers';
import {
  approveOperation,
  cancelOperation,
  getTask,
  listOperations,
  readLog,
  rejectOperation,
  retryOperation,
  startDeployment,
} from './operations';
import { planChanges, preparePlan } from './prepare';

const environment = z.enum(environmentNames);
const target = z
  .object({
    environment,
    ref: z.string().trim().min(1).max(250).optional(),
    returnTo: z.string().min(1).max(100).optional(),
    rebuild: z.boolean().optional(),
  })
  .refine(({ ref, returnTo }) => !(ref && returnTo));
const confirmation = z.object({ confirmation: z.string().max(100).optional() });
const historyQuery = z.object({
  environment,
  search: z.string().trim().max(100).optional(),
  before: z.coerce.number().int().positive().optional(),
});

export function requireProConfirmation(
  services: Services,
  session: Session,
  name: EnvironmentName,
  typed: string | undefined,
) {
  if (name !== 'pro') return;
  if (typed !== 'PRO') throw new Problem('invalidRequest', { reason: 'confirmation' });
  requireRecent(services, session);
}

const packageVersion = z.string().refine((typed) => semver.valid(typed) === typed);

/** A publication is confirmed with its version, which is then the only one that can go out. */
function requireVersion(services: Services, session: Session, typed: string | undefined) {
  const version = packageVersion.safeParse(typed);
  if (!version.success) throw new Problem('invalidRequest', { reason: 'confirmation' });
  requireRecent(services, session);
  return version.data;
}

export function deploymentRoutes(services: Services) {
  const routes = new Hono<SessionVariables>();
  const recent = requireRecentIdentity(services);
  routes.use(requireStage(services, 'active'), requireRole('user'));
  const read = (context: Context<SessionVariables>) => ({
    userId: context.get('session').userId,
    componentId: context.req.param('id') ?? '',
  });

  routes.post('/:id/deployments/plan', async (context) => {
    const { userId, componentId } = read(context);
    const plan = await preparePlan(services, userId, componentId, await readBody(context, target));
    const { kind, method, candidate, checks, ready, publication } = plan;
    return context.json({
      kind,
      method,
      candidate,
      checks,
      ready,
      publication,
      current: {
        commit: plan.environment.deployedCommit,
        version: plan.environment.deployedVersion,
      },
      changes: await planChanges(services, plan).catch(ignoreProblem),
    });
  });

  routes.post('/:id/deployments', async (context) => {
    const { userId, componentId } = read(context);
    const body = await readBody(context, z.intersection(target, confirmation));
    const session = context.get('session');
    const { component } = await getComponent(services, userId, componentId);
    if (component.target === 'npm') {
      body.ref = requireVersion(services, session, body.confirmation);
    } else {
      requireProConfirmation(services, session, body.environment, body.confirmation);
    }
    const { operationId } = await startDeployment(services, {
      userId,
      componentId,
      ...body,
      device: describeClient(services, context),
    });
    return context.json({ operationId }, 202);
  });

  routes.get('/:id/deployments/versions', async (context) => {
    const { userId, componentId } = read(context);
    const name = environment.safeParse(context.req.query('environment'));
    if (!name.success) throw new Problem('invalidRequest');
    return context.json(await listCandidates(services, userId, componentId, name.data));
  });

  routes.get('/:id/operations', async (context) => {
    const { userId, componentId } = read(context);
    const { component } = await getComponent(services, userId, componentId);
    const [found, pause] = await Promise.all([
      listOperations(services, userId, componentId),
      findPause({ services, component }),
    ]);
    return context.json({
      operations: (await withNumbers(services, component, found)).map(visible),
      autoDeployPaused: Boolean(pause),
    });
  });

  routes.post('/:id/auto-deploy/resume', recent, async (context) => {
    const { userId, componentId } = read(context);
    const { component } = await getComponent(services, userId, componentId);
    await resumeAutoDeploy({ services, component });
    await recordAction(services, context, {
      action: 'deployment',
      summary: `Despliegue automático de ${await labelOf(services, component)} reanudado`,
    });
    return context.body(null, 204);
  });

  routes.get('/:id/history', async (context) => {
    const { userId, componentId } = read(context);
    const query = historyQuery.safeParse(context.req.query());
    if (!query.success) throw new Problem('invalidRequest');
    const asked: HistoryQuery = query.data;
    return context.json(await readHistory(services, userId, componentId, asked));
  });

  routes.get('/:id/history/:environment/:number', async (context) => {
    const { userId, componentId } = read(context);
    const name = environment.safeParse(context.req.param('environment'));
    const number = Number(context.req.param('number'));
    if (!name.success || !Number.isInteger(number)) throw new Problem('notFound');
    return context.json(await readVersion(services, userId, componentId, name.data, number));
  });

  return routes;
}

export function operationRoutes(services: Services) {
  const routes = new Hono<SessionVariables>();
  routes.use(requireStage(services, 'active'), requireRole('user'));
  const taskOf = (context: Context<SessionVariables>) =>
    getTask(services, context.get('session').userId, context.req.param('id') ?? '');

  routes.get('/:id', async (context) => {
    const { userId } = context.get('session');
    return context.json(await describeOperation(services, userId, context.req.param('id')));
  });

  routes.get('/:id/log', async (context) => {
    const lines = await readLog(await taskOf(context), context.req.query('stage') ?? null);
    return context.json({ lines });
  });

  routes.post('/:id/approve', async (context) => {
    const task = await taskOf(context);
    const { confirmation: typed } = await readBody(context, confirmation);
    requireProConfirmation(services, context.get('session'), task.operation.environment, typed);
    await approveOperation(task, describeClient(services, context));
    return context.body(null, 202);
  });

  routes.post('/:id/reject', async (context) => {
    const task = await taskOf(context);
    await rejectOperation(task);
    await recordAction(services, context, {
      action: 'deployment',
      summary: await describeRefusal(task, 'rechazado'),
    });
    return context.body(null, 204);
  });

  routes.post('/:id/cancel', async (context) => {
    const task = await taskOf(context);
    await cancelOperation(task);
    await recordAction(services, context, {
      action: 'deployment',
      summary: await describeRefusal(task, 'cancelado'),
    });
    return context.body(null, 202);
  });

  routes.post('/:id/retry', async (context) => {
    const task = await taskOf(context);
    const { confirmation: typed } = await readBody(context, confirmation);
    const session = context.get('session');
    if (task.component.target === 'npm') {
      if (requireVersion(services, session, typed) !== task.operation.version) {
        throw new Problem('invalidRequest', { reason: 'confirmation' });
      }
    } else {
      requireProConfirmation(services, session, task.operation.environment, typed);
    }
    const { operationId } = await retryOperation(task, describeClient(services, context));
    return context.json({ operationId }, 202);
  });

  return routes;
}

function ignoreProblem(error: unknown): null {
  if (error instanceof Problem) return null;
  throw error;
}
