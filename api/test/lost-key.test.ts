import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { savePassword } from '../src/auth/passwords';
import { activateApp, startApp } from '../src/auth/second-factor';
import { saveConnection } from '../src/connections/connections';
import { components, environments, integrations, projects, users } from '../src/db/schema';
import { refreshComponent } from '../src/projects/refresh';
import { authenticatorCode } from '../src/security/authenticator';
import { SecretCipher } from '../src/security/secret-cipher';
import type { Services } from '../src/services';
import { answerCalls, type Reply } from './network';
import { Browser, configureMail, createTestServices, PASSWORD, PROOF, signIn } from './support';

let services: Services;
let clock: { now: Date };
let ana: Browser;
let root: Browser;
let recoveryCodes: string[];
let secret: string;
let replies: Record<string, Reply>;

const currentCode = () => authenticatorCode(secret, Math.floor(clock.now.getTime() / 30_000));

beforeEach(async () => {
  ({ services, clock } = await createTestServices(await createTestDatabase()));
  const { database, cipher } = services;
  ana = await signIn(services, 'ana');
  root = await signIn(services, 'root', 'superadmin');
  await configureMail(services);
  await database.insert(integrations).values({
    provider: 'github',
    encryptedConfiguration: await cipher.encrypt('{}', { use: 'githubIntegration' }),
    updatedAt: clock.now,
  });
  const installations = [{ id: 1, account: 'ana', kind: 'personal' as const }];
  await saveConnection(services, 'ana-id', 'github', 'ana', { installations });
  await saveConnection(services, 'ana-id', 'render', 'Ana', { token: 'rnd_demo' });

  await savePassword(services, 'root-id', PASSWORD, { resetByEmail: false });
  const user = (await database.select().from(users)).find(({ id }) => id === 'root-id');
  if (!user) throw new Error('No user');
  ({ secret } = await startApp(services, user));
  recoveryCodes = (await activateApp(services, 'root-id', await currentCode())) ?? [];
  clock.now = new Date(clock.now.getTime() + 60_000);

  services.cipher = await SecretCipher.fromBase64Key(btoa('d'.repeat(32)));
  replies = {};
  answerCalls([], replies);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('still lists the connections, without access, and lets them be connected again', async () => {
  expect((await ana.get('/connections')).status).toBe(200);
  const lost = { account: 'ana', lostAccess: true, inUse: [] };
  expect((await ana.get('/connections/github')).body).toMatchObject(lost);
  expect((await ana.delete('/connections/github')).status).toBe(204);

  replies['GET https://api.render.com/v1/owners'] = [{ owner: { name: 'Ana' }, cursor: 'a' }];
  replies['GET https://api.render.com/v1/services'] = [];
  expect((await ana.put('/connections/render', { token: 'rnd_nueva' })).status).toBe(200);
  const { body } = await ana.get('/connections/render');
  expect(body).toEqual({ provider: 'render', account: 'Ana', inUse: [], services: 0 });
});

it('marks what it cannot check', async () => {
  const { database } = services;
  const place = { userId: 'ana-id', createdAt: clock.now };
  await database.insert(projects).values({ ...place, id: 'shop', name: 'Tienda' });
  await database.insert(components).values({
    ...place,
    id: 'api',
    projectId: 'shop',
    name: 'API',
    repository: 'ana/api',
    target: 'server',
  });
  await database.insert(environments).values({ userId: 'ana-id', componentId: 'api', name: 'pre' });

  await refreshComponent(services, 'ana-id', 'api');

  const [environment] = await database.select().from(environments);
  expect(environment?.checkFailure).toBe('credentials');
});

it('lets the superadmin enter with a recovery code and set everything up again', async () => {
  const browser = new Browser(services);
  await browser.post('/auth/password/login', { identifier: 'root', proof: PROOF });
  const app = await browser.post('/auth/second-factor', {
    method: 'app',
    code: await currentCode(),
  });
  expect(app.body.code).toBe('invalidCode');
  const recovered = await browser.post('/auth/second-factor', {
    method: 'recovery',
    code: recoveryCodes[0],
  });
  expect(recovered.body).toEqual({ stage: 'active' });

  expect(await root.get('/admin/mail')).toMatchObject({ status: 200, body: null });
  const mail = { provider: 'resend', sender: 'nexus@example.com', token: 're_nuevo' };
  expect((await root.put('/admin/mail', mail)).status).toBe(200);
  expect(await root.get('/admin/integrations/github')).toMatchObject({ status: 200, body: null });
  const incomplete = await root.put('/admin/integrations/github', { appId: '1', clientId: 'x' });
  expect(incomplete.status).toBe(400);
});
