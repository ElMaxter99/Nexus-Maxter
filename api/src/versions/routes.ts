import { Hono } from 'hono';
import { z } from 'zod';
import { labelOf } from '../alerts/describe';
import { getComponentTree, getProjectTree } from '../db/projects';
import { levels } from '../domain/version-plan';
import { Problem } from '../http/problem';
import { readBody } from '../http/request';
import {
  describeClient,
  recordAction,
  requireRole,
  requireStage,
  type SessionVariables,
} from '../http/session';
import { retryRequest } from '../operations/ci-runs';
import { requireProConfirmation } from '../operations/routes';
import { refreshComponent } from '../projects/refresh';
import type { Services } from '../services';
import { awaitVersion, findAwaited, forgetAwaited, isPending, listAwaited } from './awaited';
import {
  cancelProjectCi,
  describeProjectCi,
  retryProjectCi,
  retryProjectCiJob,
  usualProjectDurations,
} from './ci';
import { advanceVersion, createVersion, describeVersion } from './creation';
import { choicesOf, describeNext, listPrepared, startRehearsal } from './rehearsal';
import { describeRequiredCi } from './required-ci';
import { describeSettings, findSettings, saveSettings, settingsChanges } from './settings';

const rehearsal = z.object({ level: z.enum(levels).default('minor') });
const creation = z.object({
  confirmation: z.string().max(100).optional(),
  deployPre: z.boolean().default(false),
});

const commitSha = z.string().regex(/^[0-9a-f]{40,64}$/);

function requireCommit(commit: string | undefined) {
  const { success, data } = commitSha.safeParse(commit);
  if (!success) throw new Problem('invalidRequest');
  return data;
}

export function componentVersionRoutes(services: Services) {
  const routes = new Hono<SessionVariables>();
  routes.use(requireStage(services, 'active'), requireRole('user'));

  routes.get('/:id/ci', async (context) => {
    const { userId } = context.get('session');
    const component = await getComponentTree(services.database, userId, context.req.param('id'));
    return context.json(await describeRequiredCi(services, [component]));
  });

  routes.get('/:id/version', async (context) => {
    const { userId } = context.get('session');
    return context.json(await describeNext(services, userId, context.req.param('id')));
  });

  routes.get('/:id/version/summary', async (context) => {
    const { userId } = context.get('session');
    return context.json(await findSettings(services, userId, context.req.param('id')));
  });

  routes.get('/:id/version/settings', async (context) => {
    const { userId } = context.get('session');
    return context.json(await describeSettings(services, userId, context.req.param('id')));
  });

  routes.put('/:id/version/settings', async (context) => {
    const { userId } = context.get('session');
    const changes = await readBody(context, settingsChanges);
    const component = await saveSettings(services, userId, context.req.param('id'), changes);
    await recordAction(services, context, {
      action: 'project',
      summary: `Versiones de ${await labelOf(services, component)} cambiadas`,
    });
    await refreshComponent(services, userId, component.id).catch(console.error);
    return context.body(null, 204);
  });

  routes.post('/:id/version/rehearsals', async (context) => {
    const { userId } = context.get('session');
    const componentId = context.req.param('id');
    const { level } = await readBody(context, rehearsal);
    const awaited = await findAwaited(services, userId, componentId);
    if (isPending(awaited)) {
      const { versionId } = awaited;
      const choices = await choicesOf(services, userId, versionId);
      return context.json({ ...(await describeVersion(services, userId, versionId)), choices });
    }
    const { id, choices } = await startRehearsal(services, userId, componentId, level);
    return context.json({ ...(await describeVersion(services, userId, id)), choices }, 201);
  });

  routes.get('/:id/version/awaited', async (context) => {
    const { userId } = context.get('session');
    const awaited = await findAwaited(services, userId, context.req.param('id'));
    if (!awaited) return context.json(null);
    const { versionId, tag, commit, deployPre, status, reason, createdAt } = awaited;
    return context.json({ versionId, tag, commit, deployPre, status, reason, createdAt });
  });

  routes.delete('/:id/version/awaited', async (context) => {
    const { userId } = context.get('session');
    const id = context.req.param('id');
    const component = await getComponentTree(services.database, userId, id);
    const forgotten = await forgetAwaited(services, userId, id);
    if (forgotten?.status === 'waiting') {
      await recordAction(services, context, {
        action: 'schedule',
        summary: `${await labelOf(services, component)} ${forgotten.tag} ya no se crea al pasar la CI`,
      });
    }
    return context.body(null, 204);
  });

  routes.get('/:id/version/ci', async (context) => {
    const { userId } = context.get('session');
    const commit = requireCommit(context.req.query('commit'));
    return context.json(await describeProjectCi(services, userId, context.req.param('id'), commit));
  });

  routes.get('/:id/version/ci/usual', async (context) => {
    const { userId } = context.get('session');
    const commit = requireCommit(context.req.query('commit'));
    return context.json(
      await usualProjectDurations(services, userId, context.req.param('id'), commit),
    );
  });

  routes.post('/:id/version/ci/:commit/cancel', async (context) => {
    const { userId } = context.get('session');
    const { id, commit } = context.req.param();
    const cut = await cancelProjectCi(services, userId, id, requireCommit(commit));
    await recordAction(services, context, {
      action: 'project',
      summary: `CI de «${cut.title}» cortada en ${await labelOf(services, cut.component)}`,
    });
    return context.body(null, 202);
  });

  routes.post('/:id/version/ci/:commit/retry', async (context) => {
    const { userId } = context.get('session');
    const { id, commit } = context.req.param();
    const { scope } = await readBody(context, retryRequest);
    const repeated = await retryProjectCi(services, userId, id, requireCommit(commit), scope);
    await recordAction(services, context, {
      action: 'project',
      summary: `CI de «${repeated.title}» repetida en ${await labelOf(services, repeated.component)}`,
    });
    return context.body(null, 202);
  });

  routes.post('/:id/version/ci/:commit/jobs/:job/retry', async (context) => {
    const { userId } = context.get('session');
    const { id, commit, job } = context.req.param();
    const repeated = await retryProjectCiJob(services, userId, id, requireCommit(commit), job);
    await recordAction(services, context, {
      action: 'project',
      summary: `CI de «${repeated.title}» repetida en ${await labelOf(services, repeated.component)}: ${repeated.job}`,
    });
    return context.body(null, 202);
  });

  return routes;
}

export function projectVersionRoutes(services: Services) {
  const routes = new Hono<SessionVariables>();
  routes.use(requireStage(services, 'active'), requireRole('user'));

  routes.get('/:id/versions', async (context) => {
    const { userId } = context.get('session');
    return context.json(await listPrepared(services, userId, context.req.param('id')));
  });

  routes.get('/:id/ci', async (context) => {
    const { userId } = context.get('session');
    const project = await getProjectTree(services.database, userId, context.req.param('id'));
    return context.json(await describeRequiredCi(services, project.components));
  });

  return routes;
}

export function versionRoutes(services: Services) {
  const routes = new Hono<SessionVariables>();
  routes.use(requireStage(services, 'active'), requireRole('user'));

  routes.get('/awaited', async (context) => {
    const { userId } = context.get('session');
    return context.json(await listAwaited(services, userId));
  });

  routes.get('/:id', async (context) => {
    const { userId } = context.get('session');
    return context.json(await describeVersion(services, userId, context.req.param('id')));
  });

  routes.post('/:id/advance', async (context) => {
    const { userId } = context.get('session');
    return context.json(await advanceVersion(services, userId, context.req.param('id')));
  });

  routes.post('/:id/await', async (context) => {
    const session = context.get('session');
    const { confirmation, deployPre } = await readBody(context, creation);
    requireProConfirmation(services, session, 'pro', confirmation);
    await awaitVersion(services, {
      userId: session.userId,
      id: context.req.param('id'),
      deployPre,
      device: describeClient(services, context),
    });
    return context.body(null, 202);
  });

  routes.post('/:id/create', async (context) => {
    const session = context.get('session');
    const id = context.req.param('id');
    const { confirmation, deployPre } = await readBody(context, creation);
    requireProConfirmation(services, session, 'pro', confirmation);
    await createVersion(services, {
      userId: session.userId,
      id,
      deployPre,
      device: describeClient(services, context),
    });
    const version = await describeVersion(services, session.userId, id);
    await forgetAwaited(services, session.userId, version.component.id).catch(console.error);
    return context.json(version, 202);
  });

  return routes;
}
