import { type Context, Hono } from 'hono';
import { z } from 'zod';
import { countAttempt, type Limit, limits } from '../auth/attempts';
import { addressRange } from '../auth/client';
import { linkCode, lookup, machine, report } from '../domain/links';
import { Problem } from '../http/problem';
import { readBody, readQuery } from '../http/request';
import { recordAction, requireRole, requireStage, type SessionVariables } from '../http/session';
import type { Services } from '../services';
import {
  applyLink,
  approveLink,
  claimLink,
  describeLink,
  findLinkByCode,
  leaveLink,
  linkPlace,
  newApplication,
  newApproval,
  newOrder,
  openLink,
  orderLink,
  prepareLink,
  readForServer,
  saveReport,
} from './links';
import { listPlaces } from './servers';

const claimed = machine.extend({ order: lookup });
const typed = z.object({ code: linkCode });

/** A terminal and the browser of its owner, who has not told it anything yet. */
export function linkRoutes(services: Services) {
  const routes = new Hono<SessionVariables>();

  routes.post('/', async (context) => {
    await countAddress(services, context, limits.linkFromAddress);
    return context.json(await openLink(services, await readBody(context, machine)));
  });

  routes.post('/claim', async (context) => {
    await countAddress(services, context, limits.linkFromAddress);
    const { order, ...server } = await readBody(context, claimed);
    return context.json(await claimLink(services, order, server));
  });

  routes.get('/server', async (context) =>
    context.json(await readForServer(services, bearer(context))),
  );

  routes.post('/server', async (context) => {
    await saveReport(services, bearer(context), await readBody(context, report));
    return context.body(null, 204);
  });

  routes.delete('/server', async (context) => {
    await leaveLink(services, bearer(context));
    return context.body(null, 204);
  });

  routes.use(requireStage(services, 'active'), requireRole('user'));

  routes.post('/find', async (context) => {
    const { userId } = context.get('session');
    await countAttempt(services, `link:${userId}`, limits.linkCode);
    const { code } = await readBody(context, typed);
    return context.json(await findLinkByCode(services, userId, code));
  });

  routes.post('/orders', async (context) => {
    const { userId } = context.get('session');
    const order = await readBody(context, newOrder);
    return context.json(await orderLink(services, { userId, ...order }));
  });

  routes.get('/places', async (context) =>
    context.json(await listPlaces(services, context.get('session').userId)),
  );

  routes.get('/:id', async (context) =>
    context.json(
      await describeLink(services, context.get('session').userId, context.req.param('id')),
    ),
  );

  routes.get('/:id/approval', async (context) => {
    const place = { userId: context.get('session').userId, ...readQuery(context, linkPlace) };
    return context.json(await prepareLink(services, context.req.param('id'), place));
  });

  routes.post('/:id/approval', async (context) => {
    const { componentId, environment, ...request } = await readBody(context, newApproval);
    const { userId, user } = context.get('session');
    const place = { userId, componentId, environment };
    const id = context.req.param('id');
    const { name, path } = await approveLink(services, id, place, user.username, {
      ...request,
      componentId,
      environment,
    });
    await recordAction(services, context, {
      action: 'project',
      summary: `Servidor ${name} vinculado con ${path}`,
    });
    return context.body(null, 204);
  });

  routes.post('/:id/application', async (context) => {
    const application = await readBody(context, newApplication);
    await applyLink(services, context.get('session'), context.req.param('id'), application);
    return context.body(null, 204);
  });

  return routes;
}

async function countAddress(services: Services, context: Context, limit: Limit) {
  const { address } = services.clientOf(context);
  await countAttempt(services, `link:${addressRange(address)}`, limit);
}

function bearer(context: Context) {
  const [, token] =
    /^Bearer ([A-Za-z0-9_-]{43})$/.exec(context.req.header('authorization') ?? '') ?? [];
  if (!token) throw new Problem('signedOut');
  return token;
}
