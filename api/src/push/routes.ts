import { Hono } from 'hono';
import { preferencesRequest } from '../alerts/preferences';
import { readBody } from '../http/request';
import {
  describeClient,
  recordAction,
  requireRole,
  requireStage,
  type SessionVariables,
} from '../http/session';
import { pushTarget } from '../providers/web-push';
import type { Services } from '../services';
import {
  addDevice,
  followSession,
  listDevices,
  readPushPreferences,
  removeDevice,
  savePushPreferences,
} from './devices';
import { pushKey } from './key';

export function pushRoutes(services: Services) {
  const routes = new Hono<SessionVariables>();
  routes.use(requireStage(services, 'active'), requireRole('user'));

  routes.get('/', async (context) => {
    const { userId } = context.get('session');
    const { publicKey } = await pushKey(services);
    const [alerts, devices] = await Promise.all([
      readPushPreferences(services, userId),
      listDevices(services, userId),
    ]);
    return context.json({
      key: publicKey,
      alerts,
      devices: devices.map(({ id, name, createdAt }) => ({ id, name, createdAt })),
    });
  });

  routes.put('/alerts', async (context) => {
    const alerts = await readBody(context, preferencesRequest);
    await savePushPreferences(services, context.get('session').userId, alerts);
    await recordAction(services, context, {
      action: 'alerts',
      summary: 'Avisos en la app cambiados',
    });
    return context.body(null, 204);
  });

  routes.post('/devices', async (context) => {
    const target = await readBody(context, pushTarget);
    const { userId, id: sessionId } = context.get('session');
    const { device: name } = describeClient(services, context);
    await addDevice(services, { userId, sessionId, name }, target);
    await recordAction(services, context, {
      action: 'alerts',
      summary: 'Avisos en la app activados',
    });
    return context.body(null, 204);
  });

  routes.post('/devices/:id/refresh', async (context) => {
    const { userId, id: sessionId } = context.get('session');
    await followSession(services, { userId, sessionId }, context.req.param('id'));
    return context.body(null, 204);
  });

  routes.delete('/devices/:id', async (context) => {
    await removeDevice(services, context.get('session').userId, context.req.param('id'));
    await recordAction(services, context, {
      action: 'alerts',
      summary: 'Avisos en la app desactivados',
    });
    return context.body(null, 204);
  });

  return routes;
}
