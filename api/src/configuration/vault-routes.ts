import { Hono } from 'hono';
import { describeSigner } from '../auth/passkeys';
import { readBody } from '../http/request';
import {
  recordAction,
  requireRecentIdentity,
  requireRole,
  requireStage,
  type SessionVariables,
} from '../http/session';
import type { Services } from '../services';
import {
  checkRecovery,
  createVault,
  describeVault,
  findRecovery,
  newVault,
  readVaultContents,
  recoveryCheck,
  rotateVault,
  rotation,
  saveViewerKey,
  viewerKey,
} from './vault';

export function vaultRoutes(services: Services) {
  const routes = new Hono<SessionVariables>();
  const recent = requireRecentIdentity(services);
  routes.use(requireStage(services, 'active'), requireRole('user'));

  routes.get('/', async (context) =>
    context.json(await describeVault(services, context.get('session').userId)),
  );

  routes.get('/recovery', async (context) =>
    context.json(await findRecovery(services, context.get('session').userId)),
  );

  routes.get('/contents', recent, async (context) =>
    context.json(await readVaultContents(services, context.get('session').userId)),
  );

  routes.post('/', recent, async (context) => {
    const { user } = context.get('session');
    await createVault(services, user.id, user.username, await readBody(context, newVault));
    await recordAction(services, context, {
      action: 'passkey',
      summary: 'Código de recuperación de secretos creado',
    });
    return context.body(null, 204);
  });

  routes.post('/check', async (context) => {
    const request = await readBody(context, recoveryCheck);
    await checkRecovery(services, context.get('session').userId, request);
    return context.body(null, 204);
  });

  routes.post('/rotation', recent, async (context) => {
    const { user } = context.get('session');
    await rotateVault(services, user.id, user.username, await readBody(context, rotation));
    await recordAction(services, context, {
      action: 'passkey',
      summary: 'Código de recuperación de secretos cambiado',
    });
    return context.body(null, 204);
  });

  routes.get('/signers/:passkeyId', async (context) =>
    context.json(
      await describeSigner(services, context.get('session').userId, context.req.param('passkeyId')),
    ),
  );

  routes.put('/keys/:passkeyId', recent, async (context) => {
    const request = await readBody(context, viewerKey);
    const { userId } = context.get('session');
    const { name } = await saveViewerKey(services, userId, context.req.param('passkeyId'), request);
    await recordAction(services, context, {
      action: 'passkey',
      summary: `Passkey activada para ver secretos: ${name}`,
    });
    return context.body(null, 204);
  });

  return routes;
}
