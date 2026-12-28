import { type Context, Hono } from 'hono';
import { z } from 'zod';
import { VERSION } from '../domain/nexus-versions';
import { Problem } from '../http/problem';
import { readBody } from '../http/request';
import { recordAction, type SessionVariables } from '../http/session';
import type { Services } from '../services';
import { createVersion, prepareVersion, versionRequest } from './creation';
import { activityId, deployVersion, followDeployment, launchVersion } from './deployments';
import { nexusScheduleRoutes } from './schedule-routes';
import { describeNexus, findNewVersion } from './status';

const creation = versionRequest.extend({ deploy: z.boolean().default(false) });

export function nexusRoutes(services: Services) {
  const routes = new Hono<SessionVariables>();

  const recordLaunch = (context: Context<SessionVariables>, version: string, id: string) =>
    recordAction(services, context, {
      action: 'nexus',
      summary: `Despliegue de Nexus ${version}`,
      change: { before: services.release.version, after: version },
      operationId: activityId(id),
    });

  routes.get('/', async (context) => context.json(await describeNexus(services)));

  routes.get('/new-version', async (context) =>
    context.json({ version: await findNewVersion(services) }),
  );

  routes.get('/versions/next', async (context) => context.json(await prepareVersion(services)));

  routes.post('/versions', async (context) => {
    const { deploy, ...request } = await readBody(context, creation);
    const { version } = request;
    await createVersion(services, request);
    await recordAction(services, context, {
      action: 'nexus',
      summary: `Nexus ${version} creada`,
    }).catch(console.error);
    if (!deploy) return context.json({ version }, 201);
    try {
      const id = await launchVersion(services, version);
      await recordLaunch(context, version, id).catch(console.error);
      return context.json({ version, deployment: { id } }, 201);
    } catch (error) {
      if (!(error instanceof Problem)) console.error(error);
      const { code, details } =
        error instanceof Problem ? error : { code: 'unexpected', details: {} };
      return context.json({ version, problem: { code, details } }, 201);
    }
  });

  routes.post('/deployments', async (context) => {
    const { version } = await readBody(context, z.object({ version: z.string().regex(VERSION) }));
    const id = await deployVersion(services, version);
    await recordLaunch(context, version, id);
    return context.json({ id }, 202);
  });

  routes.get('/deployments/:id', async (context) => {
    const id = context.req.param('id');
    if (!/^\d{1,20}$/.test(id)) throw new Problem('notFound');
    return context.json(await followDeployment(services, id));
  });

  routes.route('/schedules', nexusScheduleRoutes(services));

  return routes;
}
