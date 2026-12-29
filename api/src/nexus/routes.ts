import { type Context, Hono } from 'hono';
import { z } from 'zod';
import { VERSION } from '../domain/nexus-versions';
import { Problem } from '../http/problem';
import { readBody } from '../http/request';
import { recordAction, type SessionVariables } from '../http/session';
import { retryRequest } from '../operations/ci-runs';
import type { Services } from '../services';
import { describeActivity } from './activity';
import { cancelCi, describeCi, retryCi, retryCiJob, usualDurations } from './ci';
import { createVersion, prepareVersion, versionRequest } from './creation';
import { activityId, deployVersion, followDeployment, launchVersion } from './deployments';
import { describeNexusHistory, describeNexusVersion } from './history';
import { nextLook } from './launches';
import { getNexusRules, nexusRulesRequest, saveNexusRules } from './rules';
import { nexusScheduleRoutes } from './schedule-routes';
import { describeNexus, findNewVersion } from './status';
import { recordNexusStep } from './steps';

const COMMIT = /^[0-9a-f]{40,64}$/;
const creation = versionRequest.extend({ deploy: z.boolean().default(false) });

export function nexusRoutes(services: Services) {
  const routes = new Hono<SessionVariables>();

  const recordLaunch = async (context: Context<SessionVariables>, version: string, id: string) => {
    await recordNexusStep(services, context.get('session').user, {
      kind: 'deploy',
      version,
      deploymentId: id,
      followAt: nextLook(services),
    });
    await recordAction(services, context, {
      action: 'nexus',
      summary: `Despliegue de Nexus ${version}`,
      change: { before: services.release.version, after: version },
      operationId: activityId(id),
    });
  };

  routes.get('/', async (context) => context.json(await describeNexus(services)));

  routes.get('/activity', async (context) => context.json(await describeActivity(services)));

  routes.get('/new-version', async (context) =>
    context.json({ version: await findNewVersion(services) }),
  );

  routes.get('/history', async (context) => context.json(await describeNexusHistory(services)));

  routes.get('/history/:version', async (context) =>
    context.json(await describeNexusVersion(services, context.req.param('version'))),
  );

  routes.get('/versions/next', async (context) => context.json(await prepareVersion(services)));

  routes.post('/versions', async (context) => {
    const { deploy, ...request } = await readBody(context, creation);
    const { version } = request;
    await createVersion(services, request);
    await recordNexusStep(services, context.get('session').user, { kind: 'create', version });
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

  routes.get('/ci', async (context) => {
    const commit = z.string().regex(COMMIT).safeParse(context.req.query('commit'));
    if (!commit.success) throw new Problem('invalidRequest');
    return context.json(await describeCi(services, commit.data));
  });

  routes.get('/ci/usual', async (context) => context.json(await usualDurations(services)));

  routes.post('/ci/:id/cancel', async (context) => {
    const title = await cancelCi(services, context.req.param('id'));
    await recordAction(services, context, {
      action: 'nexus',
      summary: `CI de «${title}» cortada`,
    });
    return context.body(null, 202);
  });

  routes.post('/ci/:id/retry', async (context) => {
    const { scope } = await readBody(context, retryRequest);
    const title = await retryCi(services, context.req.param('id'), scope);
    await recordAction(services, context, {
      action: 'nexus',
      summary: `CI de «${title}» repetida`,
    });
    return context.body(null, 202);
  });

  routes.post('/ci/:id/jobs/:job/retry', async (context) => {
    const { id, job } = context.req.param();
    const repeated = await retryCiJob(services, id, job);
    await recordAction(services, context, {
      action: 'nexus',
      summary: `CI de «${repeated.title}» repetida: ${repeated.job}`,
    });
    return context.body(null, 202);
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

  routes.get('/rules', async (context) => context.json(await getNexusRules(services)));

  routes.put('/rules', async (context) => {
    await saveNexusRules(services, await readBody(context, nexusRulesRequest));
    await recordAction(services, context, {
      action: 'nexus',
      summary: 'Reglas de Nexus cambiadas',
    });
    return context.json(await getNexusRules(services));
  });

  routes.route('/schedules', nexusScheduleRoutes(services));

  return routes;
}
