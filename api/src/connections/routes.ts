import { type Context, Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { z } from 'zod';
import { providers } from '../db/schema';
import { Problem } from '../http/problem';
import { readBody } from '../http/request';
import { requireStage, type SessionVariables } from '../http/session';
import { requireIntegration } from '../integrations/settings';
import * as github from '../providers/github';
import * as render from '../providers/render';
import * as vercel from '../providers/vercel';
import type { Services } from '../services';
import { checkState, codeChallenge, codeVerifier, createState, redirectUri } from './authorization';
import {
  connectNpm,
  describeConnection,
  listConnections,
  removeConnection,
  saveConnection,
} from './connections';

const token = z.string().trim().min(1).max(500);
const authorization = z.object({
  code: z.string().min(1).max(500),
  state: z.string().min(1).max(200),
});
const npmAccount = z.object({
  account: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^@?[a-z0-9~][a-z0-9._~-]{0,213}$/)
    .transform((account) => account.replace('@', '')),
});

export function connectionRoutes(services: Services) {
  const routes = new Hono<SessionVariables>();
  routes.use(requireStage(services, 'active'));
  routes.use(
    createMiddleware<SessionVariables>(async (context, next) => {
      if (context.get('session').user.role !== 'user') throw new Problem('forbidden');
      await next();
    }),
  );

  routes.get('/', async (context) =>
    context.json(await listConnections(services, context.get('session').userId)),
  );

  routes.get('/:provider', async (context) =>
    context.json(
      await describeConnection(services, context.get('session').userId, providerOf(context)),
    ),
  );

  routes.delete('/:provider', async (context) => {
    await removeConnection(services, context.get('session').userId, providerOf(context));
    return context.body(null, 204);
  });

  routes.post('/github/authorization', async (context) => {
    const app = await requireIntegration(services, 'github');
    const state = await createState(services, context.get('session'), 'github');
    const challenge = await codeChallenge(await codeVerifier(services, state));
    const redirect = redirectUri(services, 'github');
    return context.json({ url: github.authorizationUrl(app, { state, challenge, redirect }) });
  });

  routes.post('/github', async (context) => {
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
      return context.json({ connected: true });
    } finally {
      services.runInBackground(context, github.revokeUserToken(app, access_token));
    }
  });

  routes.post('/vercel/authorization', async (context) => {
    const integration = await requireIntegration(services, 'vercel');
    const state = await createState(services, context.get('session'), 'vercel');
    return context.json({ url: vercel.installationUrl(integration, state) });
  });

  routes.post('/vercel', async (context) => {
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
    return context.json({ connected: true });
  });

  routes.put('/vercel/token', async (context) => {
    const body = await readBody(context, z.object({ token }));
    const { account, credential } = await vercel.describeToken(body.token);
    await saveConnection(services, context.get('session').userId, 'vercel', account, credential);
    return context.json({ connected: true });
  });

  routes.put('/render', async (context) => {
    const body = await readBody(context, z.object({ token }));
    const account = await render.accountName(body.token);
    await saveConnection(services, context.get('session').userId, 'render', account, body);
    return context.json({ connected: true });
  });

  routes.put('/npm', async (context) => {
    const { account } = await readBody(context, npmAccount);
    await connectNpm(services, context.get('session').userId, account);
    return context.json({ connected: true });
  });

  return routes;
}

function providerOf(context: Context) {
  const provider = providers.find((name) => name === context.req.param('provider'));
  if (!provider) throw new Problem('notFound');
  return provider;
}
