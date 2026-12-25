import { Hono } from 'hono';
import { z } from 'zod';
import { preferencesRequest } from '../alerts/preferences';
import { listProjects } from '../db/projects';
import { readBody } from '../http/request';
import {
  recordAction,
  requireRecentIdentity,
  requireRole,
  requireStage,
  type SessionVariables,
} from '../http/session';
import { readIntegration, requireIntegration } from '../integrations/settings';
import type { Services } from '../services';
import { createLink, findAccount, removeAccount, setProject, updateAccount } from './accounts';

const enabledRequest = z.object({ enabled: z.boolean() });

export function telegramRoutes(services: Services) {
  const routes = new Hono<SessionVariables>();
  const recent = requireRecentIdentity(services);
  routes.use(requireStage(services, 'active'), requireRole('user'));

  const alertsChanged = { action: 'alerts', summary: 'Avisos en Telegram cambiados' } as const;

  routes.get('/', async (context) => {
    const { userId } = context.get('session');
    const [bot, account, projects] = await Promise.all([
      readIntegration(services, 'telegram'),
      findAccount(services, userId),
      listProjects(services.database, userId),
    ]);
    return context.json({
      bot: bot?.username ?? null,
      account: account
        ? {
            name: account.name,
            enabled: account.enabled,
            lostAccess: account.lostAccessAt !== null,
            lastAlertAt: account.lastAlertAt,
            alerts: account.alerts,
          }
        : null,
      projects: projects.map(({ id, name, telegramAlerts }) => ({
        id,
        name,
        enabled: telegramAlerts,
      })),
    });
  });

  routes.post('/link', recent, async (context) => {
    const { username } = await requireIntegration(services, 'telegram');
    const { code, secondsLeft } = await createLink(services, context.get('session').userId);
    return context.json({ url: `https://t.me/${username}?start=${code}`, secondsLeft }, 201);
  });

  routes.put('/', async (context) => {
    const changes = await readBody(context, enabledRequest);
    await updateAccount(services, context.get('session').userId, changes);
    await recordAction(services, context, alertsChanged);
    return context.body(null, 204);
  });

  routes.put('/alerts', async (context) => {
    const alerts = await readBody(context, preferencesRequest);
    await updateAccount(services, context.get('session').userId, { alerts });
    await recordAction(services, context, alertsChanged);
    return context.body(null, 204);
  });

  routes.put('/projects/:id', async (context) => {
    const { enabled } = await readBody(context, enabledRequest);
    await setProject(services, context.get('session').userId, context.req.param('id'), enabled);
    await recordAction(services, context, alertsChanged);
    return context.body(null, 204);
  });

  routes.delete('/', recent, async (context) => {
    await removeAccount(services, context.get('session').userId);
    await recordAction(services, context, {
      action: 'connection',
      summary: 'Telegram desconectado',
    });
    return context.body(null, 204);
  });

  return routes;
}
