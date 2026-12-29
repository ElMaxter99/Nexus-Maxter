import { Hono } from 'hono';
import { countAttempt, limits } from '../auth/attempts';
import { Problem } from '../http/problem';
import { recordAction, requireStage, type SessionVariables } from '../http/session';
import { testMessage } from '../mail/messages';
import { sendMail } from '../mail/settings';
import type { Services } from '../services';
import { readChoices, saveChoices } from './choices';
import { hasOtherChannel, sendPushTest, sendTelegramTest } from './outbox';

export function alertRoutes(services: Services) {
  const routes = new Hono<SessionVariables>();
  routes.use(requireStage(services, 'active'));

  routes.get('/', async (context) => context.json(await readChoices(services, context, 'mail')));

  routes.put('/', async (context) => {
    const preferences = await saveChoices(services, context, 'mail');
    await recordAction(services, context, {
      action: 'alerts',
      summary: 'Avisos por correo cambiados',
    });
    return context.json(preferences);
  });

  routes.post('/test', async (context) => {
    const { user } = context.get('session');
    const { email } = user;
    if (!email && !(await hasOtherChannel(services, user.id))) throw new Problem('forbidden');
    await countAttempt(services, `alert-test:${user.id}`, limits.mail);
    const results = await Promise.allSettled([
      email &&
        sendMail(services, { userId: user.id, to: email, kind: 'test' }, async () => testMessage()),
      sendTelegramTest(services, user.id),
      sendPushTest(services, user),
    ]);
    const failed = results.find((result) => result.status === 'rejected');
    if (failed) throw failed.reason;
    return context.body(null, 204);
  });

  return routes;
}
