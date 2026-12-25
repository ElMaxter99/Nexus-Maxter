import { type Context, Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { z } from 'zod';
import { requireRecent } from '../account/routes';
import { integrationProviders, userRoles } from '../db/schema';
import { Problem } from '../http/problem';
import { newPassword, readBody } from '../http/request';
import { requireStage, type SessionVariables } from '../http/session';
import {
  integrationRequests,
  listIntegrations,
  publicIntegration,
  saveIntegration,
  verifyIntegration,
} from '../integrations/settings';
import { testMessage } from '../mail/messages';
import { mailRequest, publicMailSettings, saveMailSettings, sendTest } from '../mail/settings';
import type { Services } from '../services';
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

  routes.get('/users', async (context) => context.json(await listUsers(services)));

  routes.post('/users', async (context) =>
    context.json(await inviteUser(services, await readBody(context, invitation)), 201),
  );

  routes.get('/users/:id', async (context) =>
    context.json(await getVisibleUser(services, context.req.param('id'))),
  );

  const actions = {
    'reset-second-factor': resetSecondFactor,
    disable: disableUser,
    enable: enableUser,
  };
  for (const [name, action] of Object.entries(actions)) {
    routes.post(`/users/:id/${name}`, async (context) => {
      const user = await otherUser(context, context.req.param('id') ?? '');
      await action(services, user);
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
    return context.json({ closed: await closeUserSessions(services, user, sessionId) });
  });

  routes.post('/users/:id/password/mail', async (context) => {
    const options = await readBody(context, z.object({ closeSessions: z.boolean() }));
    const user = await otherUser(context, context.req.param('id'));
    await mailPassword(services, user, options);
    return context.json(await getVisibleUser(services, user.id));
  });

  routes.put('/users/:id/password', async (context) => {
    const { password, ...options } = await readBody(context, chosenPassword);
    const user = await otherUser(context, context.req.param('id'));
    await setPassword(services, user, password, options);
    return context.json(await getVisibleUser(services, user.id));
  });

  routes.put('/users/:id/password/change-required', async (context) => {
    const { required } = await readBody(context, z.object({ required: z.boolean() }));
    const user = await otherUser(context, context.req.param('id'));
    await requirePasswordChange(services, user, required);
    return context.json(await getVisibleUser(services, user.id));
  });

  routes.get('/mail', async (context) => context.json(await publicMailSettings(services)));

  routes.put('/mail', async (context) => {
    await saveMailSettings(services, await readBody(context, mailRequest));
    return context.json(await publicMailSettings(services));
  });

  routes.post('/mail/test', async (context) => {
    const request = await readBody(context, mailRequest);
    const recipient = context.get('session').user.email ?? request.sender;
    await sendTest(services, request, recipient, testMessage());
    return context.body(null, 204);
  });

  routes.get('/integrations', async (context) => context.json(await listIntegrations(services)));

  for (const provider of integrationProviders) {
    const path = `/integrations/${provider}`;
    const readRequest = (context: Context) => readBody(context, integrationRequests[provider]);

    routes.get(path, async (context) => context.json(await publicIntegration(services, provider)));

    routes.put(path, async (context) => {
      await saveIntegration(services, await readRequest(context));
      return context.json(await publicIntegration(services, provider));
    });

    routes.post(`${path}/test`, async (context) => {
      await verifyIntegration(services, await readRequest(context));
      return context.body(null, 204);
    });
  }

  return routes;
}
