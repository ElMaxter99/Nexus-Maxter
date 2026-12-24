import { Hono } from 'hono';
import { readBody } from '../http/request';
import {
  requireRecentIdentity,
  requireRole,
  requireStage,
  type SessionVariables,
} from '../http/session';
import type { Services } from '../services';
import { listDependents } from './dependents';
import {
  addComponents,
  changeComponent,
  changeProject,
  componentChanges,
  createProject,
  describeComponent,
  describeProject,
  listLibraries,
  listPendingCommits,
  newComponent,
  projectChanges,
  removeComponent,
  removeProject,
  summarizeProjects,
} from './projects';
import { refreshComponent } from './refresh';

export function projectRoutes(services: Services) {
  const routes = userRoutes(services);
  const recent = requireRecentIdentity(services);

  routes.get('/', async (context) =>
    context.json(await summarizeProjects(services, context.get('session').userId)),
  );

  routes.post('/', async (context) => {
    const { name } = await readBody(context, projectChanges);
    return context.json(await createProject(services, context.get('session').userId, name), 201);
  });

  routes.get('/:id', async (context) =>
    context.json(
      await describeProject(services, context.get('session').userId, context.req.param('id')),
    ),
  );

  routes.put('/:id', async (context) => {
    const { userId } = context.get('session');
    const changes = await readBody(context, projectChanges);
    await changeProject(services, userId, context.req.param('id'), changes);
    return context.body(null, 204);
  });

  routes.delete('/:id', recent, async (context) => {
    await removeProject(services, context.get('session').userId, context.req.param('id'));
    return context.body(null, 204);
  });

  routes.post('/:id/components', recent, async (context) => {
    const request = await readBody(context, newComponent);
    const { userId } = context.get('session');
    return context.json(
      await addComponents(services, userId, context.req.param('id'), request),
      201,
    );
  });

  return routes;
}

export function componentRoutes(services: Services) {
  const routes = userRoutes(services);
  const recent = requireRecentIdentity(services);

  routes.get('/:id', async (context) =>
    context.json(
      await describeComponent(services, context.get('session').userId, context.req.param('id')),
    ),
  );

  routes.put('/:id', async (context) => {
    const { userId } = context.get('session');
    const id = context.req.param('id');
    const changes = await readBody(context, componentChanges);
    const { deploysChanged } = await changeComponent(services, userId, id, changes);
    if (deploysChanged) await refreshComponent(services, userId, id);
    return context.body(null, 204);
  });

  routes.delete('/:id', recent, async (context) => {
    await removeComponent(services, context.get('session').userId, context.req.param('id'));
    return context.body(null, 204);
  });

  routes.post('/:id/refresh', async (context) => {
    const { userId } = context.get('session');
    const id = context.req.param('id');
    await refreshComponent(services, userId, id);
    return context.json(await describeComponent(services, userId, id));
  });

  routes.get('/:id/dependents', async (context) =>
    context.json(
      await listDependents(services, context.get('session').userId, context.req.param('id')),
    ),
  );

  routes.get('/:id/pending', async (context) =>
    context.json(
      await listPendingCommits(services, context.get('session').userId, context.req.param('id')),
    ),
  );

  return routes;
}

export function libraryRoutes(services: Services) {
  const routes = userRoutes(services);
  routes.get('/', async (context) =>
    context.json(await listLibraries(services, context.get('session').userId)),
  );
  return routes;
}

function userRoutes(services: Services) {
  const routes = new Hono<SessionVariables>();
  routes.use(requireStage(services, 'active'), requireRole('user'));
  return routes;
}
