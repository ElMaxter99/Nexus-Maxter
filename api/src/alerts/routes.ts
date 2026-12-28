import { Hono } from 'hono';
import { countAttempt, limits } from '../auth/attempts';
import { Problem } from '../http/problem';
import { readBody } from '../http/request';
import { recordAction, requireRole, requireStage, type SessionVariables } from '../http/session';
import { testMessage } from '../mail/messages';
import { sendMail } from '../mail/settings';
import type { Services } from '../services';
import { sendPushTest, sendTelegramTest } from './outbox';
import { preferencesRequest, readPreferences, savePreferences } from './preferences';

export function alertRoutes(services: Services) {
  const routes = new Hono<SessionVariables>();
  routes.use(requireStage(services, 'active'), requireRole('user'));

  routes.get('/', async (context) =>
    context.json(await readPreferences(services, context.get('session').userId)),
  );

  routes.put('/', async (context) => {
    const preferences = await readBody(context, preferencesRequest);
    await savePreferences(services, context.get('session').userId, preferences);
    await recordAction(services, context, {
      action: 'alerts',
      summary: 'Avisos por correo cambiados',
    });
    return context.json(preferences);
  });

  routes.post('/test', async (context) => {
    const { user } = context.get('session');
    const { email } = user;
    if (!email) throw new Problem('forbidden');
    await countAttempt(services, `alert-test:${user.id}`, limits.mail);
    const results = await Promise.allSettled([
      sendMail(services, { userId: user.id, to: email, kind: 'test' }, async () => testMessage()),
      sendTelegramTest(services, user.id),
      sendPushTest(services, user.id),
    ]);
    const failed = results.find((result) => result.status === 'rejected');
    if (failed) throw failed.reason;
    return context.body(null, 204);
  });

  return routes;
}
