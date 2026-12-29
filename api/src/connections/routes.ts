import { type Context, Hono } from 'hono';
import { z } from 'zod';
import { providers } from '../db/schema';
import { Problem } from '../http/problem';
import { readBody } from '../http/request';
import {
  recordAction,
  requireRecentIdentity,
  requireRole,
  requireStage,
  type SessionVariables,
} from '../http/session';
import { requireIntegration } from '../integrations/settings';
import * as github from '../providers/github';
import * as render from '../providers/render';
import * as vercel from '../providers/vercel';
import type { Services } from '../services';
import {
  describeRepository,
  listRepositories,
  renderAccess,
  repositoryName,
  vercelAccess,
} from './access';
import { skipCurrentExpiryAlert } from './alerts';
import { checkState, codeChallenge, codeVerifier, createState, redirectUri } from './authorization';
import {
  describeConnection,
  describeExpiry,
  expiryColumns,
  listConnections,
  removeConnection,
  saveConnection,
} from './connections';
import { addNpmAccount, listNpmPackages, removeNpmAccounts } from './npm-accounts';
import { saveNpmKey } from './npm-keys';
import { listUnpublishedPackages } from './unpublished';

const token = z.string().trim().min(1).max(500);
const authorization = z.object({
  code: z.string().min(1).max(500),
  state: z.string().min(1).max(200),
});
const npmAccount = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^@?[a-z0-9~][a-z0-9._~-]{0,213}$/)
  .transform((account) => account.replace('@', ''));

const providerNames = { github: 'GitHub', vercel: 'Vercel', render: 'Render', npm: 'npm' } as const;

export function connectionRoutes(services: Services) {
  const routes = new Hono<SessionVariables>();
  const recent = requireRecentIdentity(services);
  routes.use(requireStage(services, 'active'), requireRole('user'));

  const recordConnection = (
    context: Context<SessionVariables>,
    provider: keyof typeof providerNames,
    outcome: 'conectado' | 'desconectado' = 'conectado',
  ) =>
    recordAction(services, context, {
      action: 'connection',
      summary: `${providerNames[provider]} ${outcome}`,
    });

  routes.get('/', async (context) =>
    context.json(await listConnections(services, context.get('session').userId)),
  );

  routes.get('/github/repositories', async (context) =>
    context.json(await listRepositories(services, context.get('session').userId)),
  );

  routes.get('/github/repositories/:owner/:name', async (context) => {
    const repository = `${context.req.param('owner')}/${context.req.param('name')}`;
    if (!repositoryName.safeParse(repository).success) throw new Problem('notFound');
    return context.json(
      await describeRepository(services, context.get('session').userId, repository),
    );
  });

  routes.get('/vercel/projects', async (context) => {
    const { token, teamId } = await vercelAccess(services, context.get('session').userId);
    return context.json(await vercel.listProjects(token, teamId));
  });

  routes.get('/render/services', async (context) => {
    const { token } = await renderAccess(services, context.get('session').userId);
    return context.json(await render.listServices(token));
  });

  routes.get('/npm/packages', async (context) => {
    const accounts = await listNpmPackages(services, context.get('session').userId);
    return context.json(accounts.map(({ name, packages }) => ({ account: name, packages })));
  });

  routes.get('/npm/unpublished', async (context) =>
    context.json(await listUnpublishedPackages(services, context.get('session').userId)),
  );

  routes.put('/npm/:account/key', recent, async (context) => {
    const { success, data: account } = npmAccount.safeParse(context.req.param('account'));
    if (!success) throw new Problem('notFound');
    const { key } = await readBody(context, z.object({ key: token }));
    await saveNpmKey(services, context.get('session').userId, account, key);
    await recordAction(services, context, {
      action: 'connection',
      summary: `Clave de npm de ${account} guardada`,
    });
    return context.body(null, 204);
  });

  routes.delete('/npm/:account', recent, async (context) => {
    const { success, data: account } = npmAccount.safeParse(context.req.param('account'));
    if (!success) throw new Problem('notFound');
    await removeNpmAccounts(services, context.get('session').userId, account);
    await recordAction(services, context, {
      action: 'connection',
      summary: `${account} quitada de npm`,
    });
    return context.body(null, 204);
  });

  routes.get('/:provider', async (context) =>
    context.json(
      await describeConnection(services, context.get('session').userId, providerOf(context)),
    ),
  );

  routes.delete('/:provider', recent, async (context) => {
    const provider = providerOf(context);
    await removeConnection(services, context.get('session').userId, provider);
    await recordConnection(context, provider, 'desconectado');
    return context.body(null, 204);
  });

  routes.post('/github/authorization', recent, async (context) => {
    const app = await requireIntegration(services, 'github');
    const state = await createState(services, context.get('session'), 'github');
    const challenge = await codeChallenge(await codeVerifier(services, state));
    const redirect = redirectUri(services, 'github');
    return context.json({ url: github.authorizationUrl(app, { state, challenge, redirect }) });
  });

  routes.post('/github', recent, async (context) => {
    const { userId } = context.get('session');
    const { code, state } = await readBody(context, authorization);
    await checkState(services, context.get('session'), 'github', state);
    const app = await requireIntegration(services, 'github');
    const { access_token, error } = await github.exchangeCode(app, {
      code,
      code_verifier: await codeVerifier(services, state),
      redirect_uri: redirectUri(services, 'github'),
    });
    if (error === 'incorrect_client_credentials') {
      throw new Problem('providerRejected', { reason: 'integration' });
    }
    if (!access_token) throw new Problem('authorizationExpired');
    try {
      const user = await github.readUser(access_token);
      const installations = await github.ownInstallations(access_token, user);
      if (installations.length === 0) {
        return context.json({ connected: false, installUrl: github.installationUrl(app) });
      }
      await saveConnection(services, userId, 'github', user.login, { installations });
      await recordConnection(context, 'github');
      return context.json({ connected: true });
    } finally {
      services.runInBackground(context, github.revokeUserToken(app, access_token));
    }
  });

  routes.post('/vercel/authorization', recent, async (context) => {
    const integration = await requireIntegration(services, 'vercel');
    const state = await createState(services, context.get('session'), 'vercel');
    return context.json({ url: vercel.installationUrl(integration, state) });
  });

  routes.post('/vercel', recent, async (context) => {
    const { userId } = context.get('session');
    const { code, state } = await readBody(context, authorization);
    await checkState(services, context.get('session'), 'vercel', state);
    const integration = await requireIntegration(services, 'vercel');
    const credential = await vercel.exchangeCode(
      integration,
      code,
      redirectUri(services, 'vercel'),
    );
    const access = await vercel.accessToken(integration, credential);
    const account = await vercel.accountName(access, credential.teamId);
    await saveConnection(services, userId, 'vercel', account, credential);
    await recordConnection(context, 'vercel');
    return context.json({ connected: true });
  });

  routes.put('/vercel/token', recent, async (context) => {
    const body = await readBody(context, z.object({ token }));
    const { account, credential } = await vercel.describeToken(body.token);
    const expiry = await vercel.tokenExpiry(body.token);
    const { userId } = context.get('session');
    await saveConnection(services, userId, 'vercel', account, credential, expiry);
    if (expiry) await skipCurrentExpiryAlert(services, userId, 'vercel', expiry);
    await recordConnection(context, 'vercel');
    return context.json({ connected: true, ...describeExpiry(expiryColumns(expiry)) });
  });

  routes.put('/render', recent, async (context) => {
    const body = await readBody(context, z.object({ token }));
    const account = await render.accountName(body.token);
    await saveConnection(services, context.get('session').userId, 'render', account, body);
    await recordConnection(context, 'render');
    return context.json({ connected: true });
  });

  routes.put('/npm', recent, async (context) => {
    const { account } = await readBody(context, z.object({ account: npmAccount }));
    await addNpmAccount(services, context.get('session').userId, account);
    await recordConnection(context, 'npm');
    return context.json({ connected: true });
  });

  return routes;
}

function providerOf(context: Context) {
  const provider = providers.find((name) => name === context.req.param('provider'));
  if (!provider) throw new Problem('notFound');
  return provider;
}
