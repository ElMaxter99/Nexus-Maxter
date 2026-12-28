import { Hono } from 'hono';
import { z } from 'zod';
import { getComponentTree, getProjectTree } from '../db/projects';
import { Problem } from '../http/problem';
import { readBody } from '../http/request';
import {
  recordAction,
  requireRecentIdentity,
  requireRole,
  requireStage,
  type SessionVariables,
} from '../http/session';
import { describeOngoing } from '../operations/ongoing';
import type { Services } from '../services';
import { listDependents } from './dependents';
import { describeHistory, describeVersionJourney } from './history';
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
  projectSettings,
  removeComponent,
  removeProject,
  summarizeProjects,
} from './projects';
import { refreshComponent } from './refresh';

const searched = z.string().trim().max(100).optional();

export function projectRoutes(services: Services) {
  const routes = userRoutes(services);
  const recent = requireRecentIdentity(services);

  routes.get('/', async (context) =>
    context.json(await summarizeProjects(services, context.get('session').userId)),
  );

  routes.post('/', async (context) => {
    const { name } = await readBody(context, projectChanges);
    const project = await createProject(services, context.get('session').userId, name);
    await recordAction(services, context, {
      action: 'project',
      summary: `Proyecto ${name} creado`,
    });
    return context.json(project, 201);
  });

  routes.get('/:id', async (context) =>
    context.json(
      await describeProject(services, context.get('session').userId, context.req.param('id')),
    ),
  );

  routes.get('/:id/activity', async (context) => {
    const { userId } = context.get('session');
    const project = await getProjectTree(services.database, userId, context.req.param('id'));
    return context.json(await describeOngoing(services, userId, project.components));
  });

  routes.get('/:id/history', async (context) => {
    const { userId } = context.get('session');
    const search = searched.safeParse(context.req.query('search'));
    if (!search.success) throw new Problem('invalidRequest');
    return context.json(
      await describeHistory(services, userId, context.req.param('id'), search.data),
    );
  });

  routes.put('/:id', async (context) => {
    const { userId } = context.get('session');
    const changes = await readBody(context, projectSettings);
    const { previousName } = await changeProject(
      services,
      userId,
      context.req.param('id'),
      changes,
    );
    const renamed = previousName !== changes.name;
    await recordAction(services, context, {
      action: 'project',
      summary: renamed ? 'Nombre de un proyecto cambiado' : `Proyecto ${changes.name} cambiado`,
      ...(renamed && { change: { before: previousName, after: changes.name } }),
    });
    return context.body(null, 204);
  });

  routes.delete('/:id', recent, async (context) => {
    const { name } = await removeProject(
      services,
      context.get('session').userId,
      context.req.param('id'),
    );
    await recordAction(services, context, {
      action: 'project',
      summary: `Proyecto ${name} eliminado`,
    });
    return context.body(null, 204);
  });

  routes.post('/:id/components', recent, async (context) => {
    const request = await readBody(context, newComponent);
    const { userId } = context.get('session');
    const { project, added } = await addComponents(
      services,
      userId,
      context.req.param('id'),
      request,
    );
    if (added.length > 0) {
      const names = added.map(({ name }) => name).join(', ');
      await recordAction(services, context, {
        action: 'project',
        summary: `Componentes añadidos a ${project}: ${names}`,
      });
    }
    return context.json(added, 201);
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
    const { deploysChanged, previousName } = await changeComponent(services, userId, id, changes);
    const renamed = previousName !== changes.name;
    await recordAction(services, context, {
      action: 'project',
      summary: renamed ? 'Nombre de un componente cambiado' : `Componente ${changes.name} cambiado`,
      ...(renamed && { change: { before: previousName, after: changes.name } }),
    });
    if (deploysChanged) await refreshComponent(services, userId, id);
    return context.body(null, 204);
  });

  routes.delete('/:id', recent, async (context) => {
    const { name } = await removeComponent(
      services,
      context.get('session').userId,
      context.req.param('id'),
    );
    await recordAction(services, context, {
      action: 'project',
      summary: `Componente ${name} eliminado`,
    });
    return context.body(null, 204);
  });

  routes.post('/:id/refresh', async (context) => {
    const { userId } = context.get('session');
    const id = context.req.param('id');
    await refreshComponent(services, userId, id);
    return context.json(await describeComponent(services, userId, id));
  });

  routes.get('/:id/activity', async (context) => {
    const { userId } = context.get('session');
    const component = await getComponentTree(services.database, userId, context.req.param('id'));
    return context.json(await describeOngoing(services, userId, [component]));
  });

  routes.get('/:id/history/:version', async (context) => {
    const { userId } = context.get('session');
    const { id, version } = context.req.param();
    return context.json(await describeVersionJourney(services, userId, id, version));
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
