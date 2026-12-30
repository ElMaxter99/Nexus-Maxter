import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { confirmIdentity } from './account/confirmation';
import { accountRoutes } from './account/routes';
import { adminRoutes } from './admin/routes';
import { alertRoutes } from './alerts/routes';
import { authRoutes } from './auth/routes';
import { configurationRoutes } from './configuration/routes';
import { vaultRoutes } from './configuration/vault-routes';
import { connectionRoutes } from './connections/routes';
import { isNewer, VERSION } from './domain/nexus-versions';
import { Problem } from './http/problem';
import { linkRoutes } from './links/routes';
import { mergeRoutes } from './merges/routes';
import { deploymentRoutes, operationRoutes } from './operations/routes';
import { componentRoutes, libraryRoutes, projectRoutes } from './projects/routes';
import { pushRoutes } from './push/routes';
import { ruleRoutes, scheduleRoutes } from './schedules/routes';
import type { Services } from './services';
import { setupRoutes } from './setup/routes';
import { telegramRoutes } from './telegram/routes';
import { telegramWebhook } from './telegram/webhook';
import { componentVersionRoutes, projectVersionRoutes, versionRoutes } from './versions/routes';

const MAX_BODY_BYTES = 32_000;
const MAX_LARGE_BYTES = 1_000_000;
const LARGE_BODIES =
  /^\/api\/(admin\/telegram\/profile|components\/[^/]+\/configuration\/[^/]+\/(changes|publication)|vault\/rotation)$/;

/** Getting in, looking things up and going on with what has already started. */
const OPEN_TO_OLD_PAGES =
  /^\/api\/(auth|account\/confirmation|setup\/inspection)(\/|$)|\/(preview|plan|refresh|advance)$/;

export function createApp(services: Services) {
  const app = new Hono();

  app.get('/health', async (context) => {
    try {
      await services.database.run(sql`select 1`);
      return context.json({ status: 'ok' });
    } catch (error) {
      console.error('Database unavailable', error);
      return context.json({ status: 'unavailable' }, 503);
    }
  });

  app.route('/api/telegram/webhook', telegramWebhook(services));

  /** A Worker drops what it was doing when whoever asked for it leaves. */
  app.use('/api/*', async (context, next) => {
    const work = next();
    services.runInBackground(context, work);
    await work;
  });

  app.use('/api/*', async (context, next) => {
    const reading = context.req.method === 'GET' || context.req.method === 'HEAD';
    if (!reading && context.req.header('origin') !== services.origin) {
      throw new Problem('forbidden');
    }
    await next();
    context.header('Cache-Control', 'no-store');
    context.header('X-Nexus-Version', services.release.version);
  });
  app.use('/api/*', async (context, next) => {
    const { method, path } = context.req;
    const page = context.req.header('X-Nexus-App') ?? '';
    const changes = !['GET', 'HEAD'].includes(method) && !OPEN_TO_OLD_PAGES.test(path);
    if (changes && VERSION.test(page) && isNewer(services.release.version, page)) {
      throw new Problem('appOutdated');
    }
    await next();
  });
  const limitBody = bodyLimit({ maxSize: MAX_BODY_BYTES, onError: rejectBody });
  const limitLargeBody = bodyLimit({ maxSize: MAX_LARGE_BYTES, onError: rejectBody });
  app.use('/api/*', (context, next) =>
    (LARGE_BODIES.test(context.req.path) ? limitLargeBody : limitBody)(context, next),
  );
  app.use('/api/*', async (context, next) => {
    await confirmIdentity(services, context);
    await next();
  });
  app.route('/api/auth', authRoutes(services));
  app.route('/api/account', accountRoutes(services));
  app.route('/api/connections', connectionRoutes(services));
  app.route('/api/schedules', scheduleRoutes(services));
  app.route('/api/rules', ruleRoutes(services));
  app.route('/api/alerts', alertRoutes(services));
  app.route('/api/push', pushRoutes(services));
  app.route('/api/telegram', telegramRoutes(services));
  app.route('/api/projects', projectRoutes(services));
  app.route('/api/projects', projectVersionRoutes(services));
  app.route('/api/components', componentRoutes(services));
  app.route('/api/components', deploymentRoutes(services));
  app.route('/api/components', componentVersionRoutes(services));
  app.route('/api/components', mergeRoutes(services));
  app.route('/api/components', configurationRoutes(services));
  app.route('/api/links', linkRoutes(services));
  app.route('/api/vault', vaultRoutes(services));
  app.route('/api/versions', versionRoutes(services));
  app.route('/api/operations', operationRoutes(services));
  app.route('/api/libraries', libraryRoutes(services));
  app.route('/api/setup', setupRoutes(services));
  app.route('/api/admin', adminRoutes(services));

  app.notFound((context) => context.json({ code: 'notFound' }, 404));
  app.onError((error, context) => {
    if (!(error instanceof Problem)) {
      console.error(error);
      return context.json({ code: 'unexpected' }, 500);
    }
    const { retryAfterSeconds } = error.details;
    if (retryAfterSeconds) context.header('Retry-After', String(retryAfterSeconds));
    return context.json({ code: error.code, ...error.details }, error.status);
  });

  return app;
}

function rejectBody(): never {
  throw new Problem('invalidRequest');
}
