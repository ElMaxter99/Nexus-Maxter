import { type Context, Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { z } from 'zod';
import { requireRecent } from '../account/routes';
import { auditRoutes } from '../audit/routes';
import { integrationProviders, userRoles } from '../db/schema';
import { Problem } from '../http/problem';
import { newPassword, readBody } from '../http/request';
import { recordAction, requireStage, type SessionVariables } from '../http/session';
import {
  integrationRequests,
  listIntegrations,
  publicIntegration,
  saveIntegration,
  verifyIntegration,
} from '../integrations/settings';
import { testMessage } from '../mail/messages';
import { mailRequest, publicMailSettings, saveMailSettings, sendTest } from '../mail/settings';
import { nexusRoutes } from '../nexus/routes';
import type { Services } from '../services';
import { telegramAdminRoutes } from '../telegram/admin-routes';
import { removeBot, saveBot } from '../telegram/bot';
import { describeIntegrationChange, describeMailChange } from './changes';
import {
  closeUserSessions,
  disableUser,
  enableUser,
  getUser,
  getVisibleUser,
  inviteUser,
  listUserSessions,
  listUsers,
  mailPassword,
  requirePasswordChange,
  resetSecondFactor,
  setPassword,
} from './users';

export const accountName = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9._-]{1,38}$/);
export const accountEmail = z.string().trim().toLowerCase().pipe(z.email());

const invitation = z.object({
  username: accountName,
  email: accountEmail,
  role: z.enum(userRoles),
});

const chosenPassword = z.object({
  password: newPassword,
  mustChange: z.boolean(),
  closeSessions: z.boolean(),
});

export function adminRoutes(services: Services) {
  const routes = new Hono<SessionVariables>();
  routes.use(requireStage(services, 'active'));
  routes.use(
    createMiddleware<SessionVariables>(async (context, next) => {
      const session = context.get('session');
      if (session.user.role !== 'superadmin') throw new Problem('forbidden');
      if (context.req.method !== 'GET') requireRecent(services, session);
      await next();
    }),
  );

  async function otherUser(context: Context<SessionVariables>, id: string) {
    if (id === context.get('session').userId) throw new Problem('forbidden');
    return getUser(services, id);
  }

  const recordUserAction = (
    context: Context<SessionVariables>,
    summary: string,
    action: 'user' | 'userPassword' = 'user',
  ) => recordAction(services, context, { action, summary });

  routes.get('/users', async (context) => context.json(await listUsers(services)));

  routes.post('/users', async (context) => {
    const user = await inviteUser(services, await readBody(context, invitation));
    await recordUserAction(context, `Usuario ${user.username} invitado`);
    return context.json(user, 201);
  });

  routes.get('/users/:id', async (context) =>
    context.json(await getVisibleUser(services, context.req.param('id'))),
  );

  const actions = {
    'reset-second-factor': {
      run: resetSecondFactor,
      summary: (username: string) => `Segundo factor de ${username} quitado`,
    },
    disable: {
      run: disableUser,
      summary: (username: string) => `Usuario ${username} suspendido`,
    },
    enable: {
      run: enableUser,
      summary: (username: string) => `Usuario ${username} reactivado`,
    },
  };
  for (const [name, { run, summary }] of Object.entries(actions)) {
    routes.post(`/users/:id/${name}`, async (context) => {
      const user = await otherUser(context, context.req.param('id') ?? '');
      await run(services, user);
      await recordUserAction(context, summary(user.username));
      return context.json(await getVisibleUser(services, user.id));
    });
  }

  routes.get('/users/:id/sessions', async (context) => {
    const user = await getUser(services, context.req.param('id'));
    return context.json(await listUserSessions(services, user));
  });

  routes.post('/users/:id/sessions/close', async (context) => {
    const { sessionId } = await readBody(context, z.object({ sessionId: z.uuid().optional() }));
    const user = await otherUser(context, context.req.param('id'));
    const closed = await closeUserSessions(services, user, sessionId);
    await recordUserAction(
      context,
      `${sessionId ? 'Sesión' : 'Sesiones'} de ${user.username} ${sessionId ? 'cerrada' : 'cerradas'}`,
    );
    return context.json({ closed });
  });

  routes.post('/users/:id/password/mail', async (context) => {
    const options = await readBody(context, z.object({ closeSessions: z.boolean() }));
    const user = await otherUser(context, context.req.param('id'));
    await mailPassword(services, user, options);
    await recordUserAction(
      context,
      `Correo de contraseña enviado a ${user.username}`,
      'userPassword',
    );
    return context.json(await getVisibleUser(services, user.id));
  });

  routes.put('/users/:id/password', async (context) => {
    const { password, ...options } = await readBody(context, chosenPassword);
    const user = await otherUser(context, context.req.param('id'));
    await setPassword(services, user, password, options);
    const kind = options.mustChange ? 'Contraseña temporal generada' : 'Contraseña generada';
    await recordUserAction(context, `${kind} para ${user.username}`, 'userPassword');
    return context.json(await getVisibleUser(services, user.id));
  });

  routes.put('/users/:id/password/change-required', async (context) => {
    const { required } = await readBody(context, z.object({ required: z.boolean() }));
    const user = await otherUser(context, context.req.param('id'));
    await requirePasswordChange(services, user, required);
    await recordUserAction(
      context,
      `Cambio de contraseña ${required ? 'exigido a' : 'retirado a'} ${user.username}`,
      'userPassword',
    );
    return context.json(await getVisibleUser(services, user.id));
  });

  routes.get('/mail', async (context) => context.json(await publicMailSettings(services)));

  routes.put('/mail', async (context) => {
    const request = await readBody(context, mailRequest);
    const before = await publicMailSettings(services);
    await saveMailSettings(services, request);
    const after = await publicMailSettings(services);
    await recordAction(services, context, describeMailChange(before, after));
    return context.json(after);
  });

  routes.post('/mail/test', async (context) => {
    const request = await readBody(context, mailRequest);
    const { userId, user } = context.get('session');
    const to = user.email ?? request.sender;
    await sendTest(services, request, { userId, to }, testMessage());
    return context.body(null, 204);
  });

  routes.get('/integrations', async (context) => context.json(await listIntegrations(services)));

  for (const provider of integrationProviders) {
    const path = `/integrations/${provider}`;
    const readRequest = (context: Context) => readBody(context, integrationRequests[provider]);

    routes.get(path, async (context) => context.json(await publicIntegration(services, provider)));

    routes.put(path, async (context) => {
      const request = await readRequest(context);
      const before = await publicIntegration(services, provider);
      if (request.provider === 'telegram') await saveBot(services, request);
      else await saveIntegration(services, request);
      const after = await publicIntegration(services, provider);
      await recordAction(services, context, describeIntegrationChange(provider, before, after));
      return context.json(after);
    });

    routes.post(`${path}/test`, async (context) => {
      const verified = await verifyIntegration(services, await readRequest(context));
      return 'username' in verified
        ? context.json({ username: verified.username })
        : context.body(null, 204);
    });
  }

  routes.delete('/integrations/telegram', async (context) => {
    const { username } = await removeBot(services);
    await recordAction(services, context, {
      action: 'settings',
      summary: `Bot @${username} de Telegram quitado`,
    });
    return context.body(null, 204);
  });

  routes.route('/telegram', telegramAdminRoutes(services));
  routes.route('/audit', auditRoutes(services));
  routes.route('/nexus', nexusRoutes(services));

  return routes;
}
