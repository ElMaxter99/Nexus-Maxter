import { execFileSync } from 'node:child_process';
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { createApp } from '../../api/src/app';
import { mailInvitation } from '../../api/src/auth/codes';
import { KEY_ITERATIONS, savePassword } from '../../api/src/auth/passwords';
import { activateApp, startApp, useEmail } from '../../api/src/auth/second-factor';
import {
  authenticatorApps,
  components,
  deployments,
  environments,
  projects,
  schedules,
  users,
} from '../../api/src/db/schema';
import { requireIntegration } from '../../api/src/integrations/settings';
import { saveMailSettings } from '../../api/src/mail/settings';
import { serveWeb } from '../../api/src/runtime/node-assets';
import { openDatabase } from '../../api/src/runtime/node-database';
import { runScheduledWork } from '../../api/src/scheduled-work';
import { authenticatorCode } from '../../api/src/security/authenticator';
import { createServices } from '../../api/src/services';
import { answerProviders } from './providers';
import { configureIntegrations, openShop } from './shop';
import { Simulator } from './simulator';

const origin = process.env['ORIGIN'] ?? 'http://localhost:4310';
const outbox = new Map<string, string>();

const simulator = process.env['PROVIDERS'] === 'simulator' ? new Simulator() : undefined;

if (simulator) globalThis.fetch = simulator.answer;
else answerProviders((address, text) => outbox.set(address, codeIn(text)));

const services = await createServices(
  {
    credentialsKey: randomBytes(32).toString('base64'),
    accessKey: randomBytes(32).toString('base64'),
    origin,
  },
  {
    database: openDatabase(':memory:'),
    connectSmtp: () => Promise.reject(new Error('No network')),
    clientOf: ({ req }) => ({
      address: req.header('x-test-address') ?? '192.0.2.1',
      place: 'Málaga',
    }),
    runInBackground: (_, task) => void task.catch(console.error),
  },
);
await saveMailSettings(services, {
  provider: 'resend',
  sender: 'nexus@example.com',
  token: 're_demo',
});
await configureIntegrations(services);

export type TestAccount = {
  username: string;
  role?: 'user' | 'superadmin';
  password?: string;
  secondFactor?: 'app' | 'email';
};

const environmentNames = ['pre', 'pro'] as const;
const shop = [
  { id: 'web', name: 'Web', target: 'vercel' },
  { id: 'api', name: 'API', target: 'server' },
] as const;
const releases = [
  { version: 'v1.30.0', commit: 'e81b4d0'.padEnd(40, '0') },
  { version: 'v1.29.2', commit: 'a90c3f7'.padEnd(40, '0') },
] as const;

const app = new Hono();
app.post('/test/accounts', async (context) => {
  const account = await context.req.json<TestAccount>();
  const { database, now } = services;
  const [user] = await database
    .insert(users)
    .values({
      id: crypto.randomUUID(),
      username: account.username,
      email: `${account.username}@example.com`,
      role: account.role ?? 'user',
      status: account.password ? 'active' : 'invited',
      createdAt: now(),
      emailVerifiedAt: account.password ? now() : null,
      lastAccessAt: account.password ? now() : null,
    })
    .returning();
  if (!user) throw new Error('No user');
  if (!account.password) await mailInvitation(services, user);
  else {
    const salt = randomBytes(16);
    const proof = pbkdf2Sync(account.password, salt, KEY_ITERATIONS, 32, 'sha256');
    const password = { salt: salt.toString('base64'), proof: proof.toString('base64') };
    await savePassword(services, user.id, password, { resetByEmail: false });
  }
  if (account.secondFactor === 'email') await useEmail(services, user);
  if (account.secondFactor !== 'app') return context.json({ id: user.id });
  const { secret } = await startApp(services, user);
  const recoveryCodes = await activateApp(services, user.id, await currentCode(secret));
  await database
    .update(authenticatorApps)
    .set({ lastUsedStep: 0 })
    .where(eq(authenticatorApps.userId, user.id));
  return context.json({ id: user.id, secret, recoveryCodes });
});
app.post('/test/shop/:userId', async (context) =>
  context.text(await openShop(services, context.req.param('userId'))),
);
app.post('/test/projects/:userId', async (context) => {
  const userId = context.req.param('userId');
  const { database, now } = services;
  const createdAt = now();
  const project = { userId, id: 'shop', name: 'Tienda', createdAt };
  await database.insert(projects).values(project);
  for (const { id, name, target } of shop) {
    const component = { userId, id, projectId: project.id, name, target, createdAt };
    await database.insert(components).values({ ...component, repository: `demo/${id}` });
    for (const environment of environmentNames) {
      const place = { userId, componentId: id };
      await database.insert(environments).values({
        ...place,
        name: environment,
        branch: environment === 'pre' ? 'develop' : 'main',
        workflow: 'deploy.yml',
        workflowInput: 'ref',
        workflowAccepts: 'ref',
        deployedCommit: releases[1].commit,
        deployedVersion: releases[1].version,
      });
      await database.insert(deployments).values(
        releases.map(({ version, commit }, index) => ({
          ...place,
          environment,
          externalId: commit,
          number: releases.length - index,
          version,
          commit,
          title: version,
          status: 'succeeded' as const,
          createdAt: new Date(createdAt.getTime() - index * 86_400_000),
        })),
      );
    }
  }
  return context.body(null, 204);
});
app.patch('/test/schedules/:userId', async (context) => {
  const changes = Object.entries(await context.req.json<Record<string, unknown>>());
  const isMoment = (name: string) => name.endsWith('At') || name === 'movedTo';
  await services.database
    .update(schedules)
    .set(
      Object.fromEntries(
        changes.map(([name, value]) => [name, isMoment(name) ? new Date(String(value)) : value]),
      ),
    )
    .where(eq(schedules.userId, context.req.param('userId')));
  return context.body(null, 204);
});
app.post('/test/telegram', async (context) => {
  const bot = await requireIntegration(services, 'telegram');
  return createApp(services).request('/api/telegram/webhook', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-telegram-bot-api-secret-token': bot.webhookSecret,
    },
    body: await context.req.text(),
  });
});
app.get('/test/authenticator/:secret', async (context) =>
  context.text(await currentCode(context.req.param('secret'))),
);
app.get('/test/mail/:address', (context) => {
  const address = context.req.param('address');
  const [last] = simulator?.mailsTo(address).slice(-1) ?? [];
  return context.text(last ? codeIn(last.text) : (outbox.get(address) ?? ''));
});
app.get('/test/mails/:address', (context) =>
  context.json(simulator?.mailsTo(context.req.param('address')) ?? []),
);
app.patch('/test/shops/:owner', async (context) => {
  Object.assign(
    simulator?.shop(context.req.param('owner')).settings ?? {},
    await context.req.json(),
  );
  return context.body(null, 204);
});
app.post('/test/shops/:owner/previews', (context) => {
  simulator?.shop(context.req.param('owner')).pushPreview();
  return context.body(null, 204);
});
app.post('/test/schedules/:userId/due', async (context) => {
  const due = services.now();
  await services.database
    .update(schedules)
    .set({ nextRunAt: due, attemptAt: due })
    .where(eq(schedules.userId, context.req.param('userId')));
  await runScheduledWork(services);
  return context.body(null, 204);
});
app.all('*', (context) => web.fetch(context.req.raw, context.env));

const web = serveWeb(createApp(services));
serve({
  fetch: app.fetch,
  port: Number(new URL(origin).port),
  ...(origin.startsWith('https:') && { createServer, serverOptions: createCertificate() }),
});

function createCertificate() {
  const directory = mkdtempSync(join(tmpdir(), 'nexus-e2e-'));
  const [keyPath, certPath] = [join(directory, 'key.pem'), join(directory, 'cert.pem')];
  try {
    execFileSync(
      'openssl',
      [
        ...'req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 1'.split(' '),
        ...['-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'],
        ...['-keyout', keyPath, '-out', certPath],
      ],
      { stdio: 'ignore' },
    );
    return { key: readFileSync(keyPath), cert: readFileSync(certPath) };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function codeIn(text: string) {
  return /\b\d{6}\b/.exec(text)?.[0] ?? '';
}

function currentCode(secret: string) {
  return authenticatorCode(secret, Math.floor(Date.now() / 30_000));
}
