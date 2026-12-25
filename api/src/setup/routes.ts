import { Hono } from 'hono';
import { z } from 'zod';
import { repositoryName } from '../connections/access';
import { readBody } from '../http/request';
import {
  recordAction,
  requireRecentIdentity,
  requireRole,
  requireStage,
  type SessionVariables,
} from '../http/session';
import type { Services } from '../services';
import {
  createSetupBranch,
  describeSetup,
  inspectRepository,
  openSetup,
  previewSetup,
  secretsKey,
  secretValue,
  setupRequest,
  storeSecret,
  target,
} from './setup';

export function setupRoutes(services: Services) {
  const routes = new Hono<SessionVariables>();
  const recent = requireRecentIdentity(services);
  routes.use(requireStage(services, 'active'), requireRole('user'));

  routes.post('/inspection', async (context) => {
    const request = await readBody(context, target);
    return context.json(await inspectRepository(services, context.get('session').userId, request));
  });

  routes.post('/preview', async (context) => {
    const request = await readBody(context, setupRequest);
    return context.json(await previewSetup(services, context.get('session').userId, request));
  });

  routes.get('/components/:id', async (context) =>
    context.json(
      await describeSetup(services, context.get('session').userId, context.req.param('id')),
    ),
  );

  routes.post('/branch', recent, async (context) => {
    const request = await readBody(context, setupRequest);
    const created = await createSetupBranch(services, context.get('session').userId, request);
    if (created.branch) {
      await recordAction(services, context, {
        action: 'project',
        summary: `Rama de configuración creada en ${request.repository}`,
      });
    }
    return context.json(created);
  });

  routes.post('/pull-request', recent, async (context) => {
    const request = await readBody(context, setupRequest);
    const opened = await openSetup(services, context.get('session').userId, request);
    if (opened.pullRequest) {
      await recordAction(services, context, {
        action: 'project',
        summary: `PR de configuración abierta en ${request.repository}`,
      });
    }
    return context.json(opened);
  });

  routes.post('/secrets/key', async (context) => {
    const { repository } = await readBody(context, z.object({ repository: repositoryName }));
    return context.json(await secretsKey(services, context.get('session').userId, repository));
  });

  routes.put('/secrets', recent, async (context) => {
    const request = await readBody(context, secretValue);
    await storeSecret(services, context.get('session').userId, request);
    await recordAction(services, context, {
      action: 'project',
      summary: `Secreto ${request.name} guardado en ${request.repository}`,
    });
    return context.body(null, 204);
  });

  return routes;
}
