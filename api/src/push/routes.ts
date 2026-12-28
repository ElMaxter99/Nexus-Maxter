import { Hono } from 'hono';
import { readChoices, saveChoices } from '../alerts/choices';
import { readBody } from '../http/request';
import { describeClient, recordAction, requireStage, type SessionVariables } from '../http/session';
import { pushTarget } from '../providers/web-push';
import type { Services } from '../services';
import { addDevice, followSession, listDevices, removeDevice } from './devices';
import { pushKey } from './key';

export function pushRoutes(services: Services) {
  const routes = new Hono<SessionVariables>();
  routes.use(requireStage(services, 'active'));

  routes.get('/', async (context) => {
    const { userId } = context.get('session');
    const { publicKey } = await pushKey(services);
    const [alerts, devices] = await Promise.all([
      readChoices(services, context, 'push'),
      listDevices(services, userId),
    ]);
    return context.json({
      key: publicKey,
      alerts,
      devices: devices.map(({ id, name, createdAt }) => ({ id, name, createdAt })),
    });
  });

  routes.put('/alerts', async (context) => {
    await saveChoices(services, context, 'push');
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
