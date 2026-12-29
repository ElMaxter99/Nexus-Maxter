import { type Context, Hono } from 'hono';
import { environmentNames } from '../db/schema';
import { Problem } from '../http/problem';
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
  describeConfiguration,
  discardChanges,
  discarded,
  listConfigurationVersions,
  newChanges,
  type Place,
  pastVersion,
  proposeSpecification,
  publication,
  publishConfiguration,
  readSecrets,
  restoreVersion,
  saveChanges,
  specification,
} from './configuration';

export function configurationRoutes(services: Services) {
  const routes = new Hono<SessionVariables>();
  const recent = requireRecentIdentity(services);
  routes.use(requireStage(services, 'active'), requireRole('user'));

  routes.get('/:id/configuration/:environment', async (context) =>
    context.json(await describeConfiguration(services, placeOf(context))),
  );

  routes.get('/:id/configuration/:environment/secrets', async (context) =>
    context.json(await readSecrets(services, placeOf(context))),
  );

  routes.put('/:id/configuration/:environment/changes', recent, async (context) => {
    const { changes } = await readBody(context, newChanges);
    await saveChanges(services, placeOf(context), changes);
    return context.body(null, 204);
  });

  routes.post('/:id/configuration/:environment/discard', async (context) => {
    const { names } = await readBody(context, discarded);
    await discardChanges(services, placeOf(context), names);
    return context.body(null, 204);
  });

  routes.post('/:id/configuration/:environment/publication', async (context) => {
    const request = await readBody(context, publication);
    const place = placeOf(context);
    const { username } = context.get('session').user;
    const { name, version } = await publishConfiguration(services, place, username, request);
    await recordAction(services, context, {
      action: 'project',
      summary: `Configuración ${version} de ${name} publicada en ${place.environment.toUpperCase()}`,
    });
    return context.json({ version });
  });

  routes.post('/:id/configuration/:environment/specification', recent, async (context) => {
    const request = await readBody(context, specification);
    const { repository, pullRequest } = await proposeSpecification(
      services,
      placeOf(context),
      request,
    );
    await recordAction(services, context, {
      action: 'project',
      summary: `PR de nexus.yaml abierta en ${repository}`,
    });
    return context.json(pullRequest);
  });

  routes.get('/:id/configuration/:environment/versions', async (context) =>
    context.json(await listConfigurationVersions(services, placeOf(context))),
  );

  routes.post(
    '/:id/configuration/:environment/versions/:commit/restore',
    recent,
    async (context) => {
      const commit = pastVersion.safeParse(context.req.param('commit'));
      if (!commit.success) throw new Problem('invalidRequest');
      await restoreVersion(services, placeOf(context), commit.data);
      return context.body(null, 204);
    },
  );

  return routes;
}

function placeOf(context: Context<SessionVariables>): Place {
  const environment = environmentNames.find((name) => name === context.req.param('environment'));
  if (!environment) throw new Problem('notFound');
  const componentId = context.req.param('id') ?? '';
  return { userId: context.get('session').userId, componentId, environment };
}
