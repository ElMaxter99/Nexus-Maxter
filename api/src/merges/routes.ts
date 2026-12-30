import { type Context, Hono } from 'hono';
import { z } from 'zod';
import { readBody } from '../http/request';
import { describeClient, requireRole, requireStage, type SessionVariables } from '../http/session';
import type { Services } from '../services';
import { checkMerge, compareBranch, listMergeable, mergeBranch, rehearse } from './merges';

const branch = z.string().min(1).max(250);
const commit = z.string().regex(/^[0-9a-f]{40,64}$/);

/** Each step of the simulation is asked for apart, so that whoever waits sees them pass. */
export function mergeRoutes(services: Services) {
  const routes = new Hono<SessionVariables>();
  routes.use(requireStage(services, 'active'), requireRole('user'));
  const read = (context: Context<SessionVariables>) =>
    [context.get('session').userId, context.req.param('id') ?? ''] as const;

  routes.get('/:id/branches', async (context) =>
    context.json(await listMergeable(services, ...read(context))),
  );

  routes.post('/:id/merges/compare', async (context) => {
    const chosen = await readBody(context, z.object({ branch }));
    return context.json(await compareBranch(services, ...read(context), chosen.branch));
  });

  routes.post('/:id/merges/rehearsal', async (context) => {
    const tips = await readBody(context, z.object({ head: commit, base: commit }));
    return context.json(await rehearse(services, ...read(context), tips));
  });

  routes.post('/:id/merges/checks', async (context) => {
    const { head } = await readBody(context, z.object({ head: commit }));
    return context.json(await checkMerge(services, ...read(context), head));
  });

  routes.post('/:id/merges', async (context) => {
    const tips = await readBody(context, z.object({ branch, head: commit, base: commit }));
    const device = describeClient(services, context);
    return context.json(await mergeBranch(services, ...read(context), tips, device));
  });

  return routes;
}
