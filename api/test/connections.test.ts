import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { checkOldestConnection } from '../src/connections/check';
import { components, connections, integrations, projects } from '../src/db/schema';
import { rejection } from '../src/providers/request';
import { encodeBase64 } from '../src/security/encoding';
import type { Services } from '../src/services';
import { answerCalls, type Call, failure, pem, type Reply } from './network';
import {
  type Browser,
  captureResend,
  configureMail,
  createTestServices,
  type Mail,
  ORIGIN,
  signIn,
} from './support';

let services: Services;
let clock: { now: Date };
let settled: () => Promise<unknown>;
let calls: Call[];
let replies: Record<string, Reply>;
let privateKey: string;

const VERCEL_TOKEN = 'POST https://api.vercel.com/v2/oauth/access_token';
const vercelSettings = { slug: 'nexus', clientId: 'oac_demo', clientSecret: 'secreto' };
const aProject = (number: number) => ({ id: `prj_${number}`, name: `web-${number}` });

const gitHubSettings = () => ({
  appId: '1234',
  clientId: 'Iv1.demo',
  clientSecret: 'secreto',
  privateKey,
  webhookSecret: 'aviso',
});

function gitHubAnswers() {
  Object.assign(replies, {
    'GET https://api.github.com/app': { slug: 'nexus-demo', client_id: 'Iv1.demo' },
    'POST https://github.com/login/oauth/access_token': ({ body }: Call) =>
      body.includes('code=valido')
        ? { access_token: 'ghu_demo' }
        : { error: 'bad_verification_code' },
    'GET https://api.github.com/user': { id: 7, login: 'ana-dev' },
    'GET https://api.github.com/user/installations': {
      installations: [
        { id: 1, account: { id: 7, login: 'ana-dev', type: 'User' } },
        { id: 2, account: { id: 8, login: 'tienda', type: 'Organization' } },
        { id: 3, account: { id: 9, login: 'ajena', type: 'Organization' } },
        { id: 4, account: { id: 10, login: 'amigo', type: 'User' } },
      ],
    },
    'GET https://api.github.com/user/memberships/orgs/tienda': { role: 'admin', state: 'active' },
    'GET https://api.github.com/user/memberships/orgs/ajena': { role: 'member', state: 'active' },
    'DELETE https://api.github.com/applications/Iv1.demo/token': () =>
      new Response(null, { status: 204 }),
    'POST https://api.github.com/app/installations/1/access_tokens': { token: 'ghs_1' },
    'POST https://api.github.com/app/installations/2/access_tokens': { token: 'ghs_2' },
    'GET https://api.github.com/installation/repositories': ({ headers }: Call) => ({
      total_count: headers.get('authorization') === 'Bearer ghs_1' ? 9 : 12,
    }),
  });
}

const signedIn = (username: string, role?: 'user' | 'superadmin') =>
  signIn(services, username, role);

async function configure(provider: 'github' | 'vercel', settings: object) {
  const admin = await signedIn('root', 'superadmin');
  const saved = await admin.put(`/admin/integrations/${provider}`, settings);
  expect(saved.status).toBe(200);
  calls.length = 0;
  return admin;
}

async function authorize(browser: Browser, provider: 'github' | 'vercel') {
  const { body } = await browser.post(`/connections/${provider}/authorization`);
  const url = new URL(body.url);
  return { url, state: url.searchParams.get('state') ?? '' };
}

async function useConnection(userId: string, connectionId: string) {
  const createdAt = services.now();
  await services.database
    .insert(projects)
    .values({ userId, id: 'shop', name: 'Tienda', createdAt });
  await services.database.insert(components).values({
    userId,
    id: 'web',
    projectId: 'shop',
    name: 'Web',
    repository: 'demo/web',
    target: 'vercel',
    connectionId,
    createdAt,
  });
}

beforeEach(async () => {
  ({ services, clock, settled } = await createTestServices(await createTestDatabase()));
  privateKey = (await pem('pkcs1')).text;
  calls = [];
  replies = {
    [VERCEL_TOKEN]: ({ body }: Call) => {
      if (body.includes('icfg_nexuscheck')) return failure(400, { error: 'invalid_grant' });
      if (body.includes('code=caducado')) return failure(400, { error: 'invalid_grant' });
      return { access_token: 'corto', installation_id: 'icfg_1', team_id: 'team_1' };
    },
  };
  answerCalls(calls, replies);
});

afterEach(() => vi.unstubAllGlobals());

describe('integrations', () => {
  it('are checked, saved and shown without secrets', async () => {
    gitHubAnswers();
    const admin = await signedIn('root', 'superadmin');
    expect((await admin.get('/admin/integrations')).body).toEqual([
      { provider: 'github', configured: false },
      { provider: 'vercel', configured: false },
      { provider: 'telegram', configured: false },
    ]);
    expect((await admin.post('/admin/integrations/github/test', gitHubSettings())).status).toBe(
      204,
    );
    expect((await admin.get('/admin/integrations/github')).body).toBeNull();

    const saved = await admin.put('/admin/integrations/github', gitHubSettings());
    expect(saved.body).toEqual({ appId: '1234', clientId: 'Iv1.demo' });
    const { appId, clientId } = gitHubSettings();
    expect((await admin.put('/admin/integrations/github', { appId, clientId })).status).toBe(200);
    const otherApp = { appId: '99', clientId };
    expect((await admin.put('/admin/integrations/github', otherApp)).status).toBe(400);
    const [row] = await services.database.select().from(integrations);
    expect(row?.encryptedConfiguration).not.toContain('secreto');
  });

  it.each(['pkcs1', 'pkcs8'] as const)('sign as the app with a %s key', async (kind) => {
    gitHubAnswers();
    const { text, publicKey } = await pem(kind);
    privateKey = text;
    await signedIn('root', 'superadmin').then((admin) =>
      admin.post('/admin/integrations/github/test', gitHubSettings()),
    );
    const token = calls
      .find(({ url }) => url.endsWith('/app'))
      ?.headers.get('authorization')
      ?.replace('Bearer ', '');
    const [header = '', payload = '', signature = ''] = token?.split('.') ?? [];
    const bytes = (part: string) =>
      Uint8Array.from(atob(part.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
    const valid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      publicKey,
      bytes(signature),
      new TextEncoder().encode(`${header}.${payload}`),
    );
    expect(valid).toBe(true);
    const seconds = clock.now.getTime() / 1000;
    expect(JSON.parse(new TextDecoder().decode(bytes(payload)))).toEqual({
      iat: seconds - 60,
      exp: seconds + 540,
      iss: '1234',
    });
  });

  it.each([
    ['privateKey', () => ({ privateKey: 'no es una clave' }), {}],
    ['privateKey', () => ({}), { 'GET https://api.github.com/app': () => failure(401) }],
    ['appId', () => ({}), { 'GET https://api.github.com/app': () => failure(404) }],
    ['clientId', () => ({ clientId: 'Iv1.otra' }), {}],
    [
      'clientSecret',
      () => ({}),
      {
        'POST https://github.com/login/oauth/access_token': {
          error: 'incorrect_client_credentials',
        },
      },
    ],
  ])('say that the %s is wrong', async (reason, changes, answers) => {
    gitHubAnswers();
    Object.assign(replies, answers);
    const admin = await signedIn('root', 'superadmin');
    const response = await admin.put('/admin/integrations/github', {
      ...gitHubSettings(),
      ...changes(),
    });
    expect(response).toMatchObject({ status: 502, body: { code: 'providerRejected', reason } });
    expect((await admin.get('/admin/integrations/github')).body).toBeNull();
  });

  it('tell a wrong Vercel secret from a missing one', async () => {
    const admin = await signedIn('root', 'superadmin');
    const { clientSecret: _, ...incomplete } = vercelSettings;
    expect((await admin.put('/admin/integrations/vercel', incomplete)).status).toBe(400);
    replies[VERCEL_TOKEN] = () => failure(401, { error: 'invalid_client' });
    expect((await admin.put('/admin/integrations/vercel', vercelSettings)).body).toEqual({
      code: 'providerRejected',
      reason: 'clientSecret',
    });
  });

  it('are only for the superadmin', async () => {
    const ana = await signedIn('ana');
    expect((await ana.get('/admin/integrations')).status).toBe(403);
    expect((await ana.put('/admin/integrations/vercel', vercelSettings)).status).toBe(403);
  });
});

describe('connections', () => {
  it('start empty and are not for the superadmin', async () => {
    const ana = await signedIn('ana');
    expect((await ana.get('/connections')).body).toEqual([
      { provider: 'github', account: null, integrationConfigured: false },
      { provider: 'vercel', account: null, integrationConfigured: false },
      { provider: 'render', account: null },
      { provider: 'npm', account: null },
    ]);
    expect((await ana.post('/connections/github/authorization')).body).toEqual({
      code: 'integrationNotConfigured',
    });
    expect((await ana.get('/connections/github')).status).toBe(404);
    expect((await ana.get('/connections/otra')).status).toBe(404);
    const root = await signedIn('root', 'superadmin');
    expect((await root.get('/connections')).status).toBe(403);
  });

  it('join the GitHub accounts the user owns or administers', async () => {
    gitHubAnswers();
    await configure('github', gitHubSettings());
    const ana = await signedIn('ana');
    const { url, state } = await authorize(ana, 'github');
    expect(url.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/connect/github`);

    const connected = await ana.post('/connections/github', { code: 'valido', state });
    expect(connected.body).toEqual({ connected: true });
    const verifier = new URLSearchParams(calls[0]?.body).get('code_verifier') ?? '';
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    expect(
      encodeBase64(new Uint8Array(digest))
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replaceAll('=', ''),
    ).toBe(url.searchParams.get('code_challenge'));
    await settled();
    expect(calls.at(-1)?.method).toBe('DELETE');

    expect((await ana.get('/connections')).body[0]).toEqual({
      provider: 'github',
      account: 'ana-dev',
      accounts: 2,
      integrationConfigured: true,
    });
    expect((await ana.get('/connections/github')).body).toEqual({
      provider: 'github',
      account: 'ana-dev',
      inUse: [],
      accounts: [
        { name: 'ana-dev', kind: 'personal', repositories: 9 },
        { name: 'tienda', kind: 'organization', repositories: 12 },
      ],
      manageUrl: 'https://github.com/apps/nexus-demo/installations/new',
    });
  });

  it('lose GitHub only when no account is left', async () => {
    gitHubAnswers();
    await configure('github', gitHubSettings());
    const ana = await signedIn('ana');
    const { state } = await authorize(ana, 'github');
    await ana.post('/connections/github', { code: 'valido', state });
    const checkLater = async () => {
      clock.now = new Date(clock.now.getTime() + 60 * 60_000);
      await checkOldestConnection(services);
      return (await ana.get('/connections')).body[0].lostAccess;
    };
    replies['POST https://api.github.com/app/installations/1/access_tokens'] = () => failure(403);
    expect(await checkLater()).toBeUndefined();
    replies['POST https://api.github.com/app/installations/2/access_tokens'] = () => failure(404);
    expect(await checkLater()).toBe(true);
  });

  it('send to install the app when it is nowhere yet', async () => {
    gitHubAnswers();
    replies['GET https://api.github.com/user/installations'] = { installations: [] };
    await configure('github', gitHubSettings());
    const ana = await signedIn('ana');
    const { state } = await authorize(ana, 'github');
    expect((await ana.post('/connections/github', { code: 'valido', state })).body).toEqual({
      connected: false,
      installUrl: 'https://github.com/apps/nexus-demo/installations/new',
    });
    expect((await ana.get('/connections/github')).status).toBe(404);
  });

  it('only finish for the session that started them, and in time', async () => {
    gitHubAnswers();
    await configure('github', gitHubSettings());
    const ana = await signedIn('ana');
    const leo = await signedIn('leo');
    const { state } = await authorize(ana, 'github');
    const expired = { status: 409, body: { code: 'authorizationExpired' } };

    expect(await leo.post('/connections/github', { code: 'valido', state })).toMatchObject(expired);
    const forged = `9${state}`;
    expect(await ana.post('/connections/github', { code: 'valido', state: forged })).toMatchObject(
      expired,
    );
    expect(await ana.post('/connections/github', { code: 'usado', state })).toMatchObject(expired);
    clock.now = new Date(clock.now.getTime() + 31 * 60_000);
    expect(await ana.post('/connections/github', { code: 'valido', state })).toMatchObject(expired);
  });

  it('use short Vercel tokens and uninstall on the way out', async () => {
    Object.assign(replies, {
      'GET https://api.vercel.com/v2/teams/team_1': { id: 'team_1', slug: 'tienda' },
      'GET https://api.vercel.com/v10/projects': ({ url }: Call) =>
        url.includes('from=2')
          ? { projects: [aProject(4)], pagination: { next: null } }
          : { projects: [aProject(1), aProject(2), aProject(3)], pagination: { next: 2 } },
      'DELETE https://api.vercel.com/v1/integrations/configuration/icfg_1': () =>
        new Response(null, { status: 204 }),
    });
    await configure('vercel', vercelSettings);
    const ana = await signedIn('ana');
    const { url, state } = await authorize(ana, 'vercel');
    expect(url.href).toContain('https://vercel.com/integrations/nexus/new?state=');
    expect((await ana.post('/connections/vercel', { code: 'caducado', state })).body).toEqual({
      code: 'authorizationExpired',
    });
    await ana.post('/connections/vercel', { code: 'valido', state });

    expect((await ana.get('/connections/vercel')).body).toEqual({
      provider: 'vercel',
      account: 'tienda',
      inUse: [],
      projects: 4,
      manageUrl: 'https://vercel.com/dashboard/integrations/icfg_1',
    });
    const [row] = await services.database.select().from(connections);
    const context = { userId: 'ana-id', connectionId: 'vercel' };
    const stored = await services.cipher.decrypt(row?.encryptedCredential ?? '', context);
    expect(stored).not.toContain('corto');
    expect((await ana.delete('/connections/vercel')).status).toBe(204);
    expect(calls.at(-1)).toMatchObject({
      method: 'DELETE',
      url: 'https://api.vercel.com/v1/integrations/configuration/icfg_1?teamId=team_1',
    });
  });

  it('accept a Vercel token instead', async () => {
    Object.assign(replies, {
      'GET https://api.vercel.com/v2/user': {
        user: { username: 'ana', defaultTeamId: 'team_2' },
      },
      'GET https://api.vercel.com/v2/teams': {
        teams: [
          { id: 'team_1', slug: 'otra' },
          { id: 'team_2', slug: 'tienda' },
        ],
      },
    });
    const ana = await signedIn('ana');
    expect((await ana.put('/connections/vercel/token', { token: 'vcp_demo' })).status).toBe(200);
    expect((await ana.get('/connections')).body[1].account).toBe('tienda');
    replies['GET https://api.vercel.com/v2/user'] = () => failure(403);
    expect((await ana.put('/connections/vercel/token', { token: 'malo' })).body).toEqual({
      code: 'providerRejected',
      reason: 'permissions',
    });
  });

  describe('with a Vercel token', () => {
    const CURRENT = 'GET https://api.vercel.com/v5/user/tokens/current';
    const USER = 'GET https://api.vercel.com/v2/user';
    const expiresAt = '2027-03-23T20:00:00.000Z';
    const hour = 60 * 60_000;
    const later = (hours: number) => {
      clock.now = new Date(clock.now.getTime() + hours * hour);
    };
    const vercelIn = async (browser: Browser) => (await browser.get('/connections')).body[1];

    beforeEach(() => {
      Object.assign(replies, {
        [USER]: { user: { username: 'ana' } },
        'GET https://api.vercel.com/v2/teams': { teams: [] },
        [CURRENT]: { token: { expiresAt: Date.parse(expiresAt) } },
      });
    });

    it('find out when it expires', async () => {
      const ana = await signedIn('ana');
      await ana.put('/connections/vercel/token', { token: 'vcp_demo' });
      expect(await vercelIn(ana)).toMatchObject({ account: 'ana', expiresAt });

      replies[CURRENT] = { token: {} };
      await ana.put('/connections/vercel/token', { token: 'vcp_eterno' });
      expect((await vercelIn(ana)).expiresAt).toBeNull();
    });

    it('connect anyway when Vercel does not say, and ask again later', async () => {
      replies[CURRENT] = () => failure(500);
      const ana = await signedIn('ana');
      await ana.put('/connections/vercel/token', { token: 'vcp_demo' });
      expect(await vercelIn(ana)).not.toHaveProperty('expiresAt');

      replies[CURRENT] = { token: { expiresAt: Date.parse(expiresAt) } };
      calls.length = 0;
      await checkOldestConnection(services);
      expect(calls).toHaveLength(0);
      later(1);
      await checkOldestConnection(services);
      expect((await vercelIn(ana)).expiresAt).toBe(expiresAt);
    });

    it('notice when it stops working and when it is replaced', async () => {
      const ana = await signedIn('ana');
      await ana.put('/connections/vercel/token', { token: 'vcp_demo' });
      const lostAt = async () =>
        (await services.database.select().from(connections))[0]?.lostAccessAt;

      replies[USER] = () => failure(500);
      later(1);
      await checkOldestConnection(services);
      expect(await lostAt()).toBeNull();

      replies[USER] = () => failure(403);
      later(1);
      const since = clock.now;
      await checkOldestConnection(services);
      later(1);
      await checkOldestConnection(services);
      expect(await lostAt()).toEqual(since);
      expect(await vercelIn(ana)).toMatchObject({ lostAccess: true, expiresAt });

      replies[USER] = { user: { username: 'ana' } };
      await ana.put('/connections/vercel/token', { token: 'vcp_nuevo' });
      expect(await vercelIn(ana)).not.toHaveProperty('lostAccess');
    });

    describe('and mail', () => {
      let outbox: Mail[];
      const subjects = () => outbox.map(({ subject }) => subject);
      const checkAt = async (moment: string) => {
        clock.now = new Date(moment);
        await checkOldestConnection(services);
      };

      beforeEach(async () => {
        await configureMail(services);
        outbox = [];
        replies['POST https://api.resend.com/emails'] = ({ body }: Call) =>
          captureResend(outbox)(null, { body });
      });

      it('warn 14 and 3 days before, and once it has expired', async () => {
        const ana = await signedIn('ana');
        await ana.put('/connections/vercel/token', { token: 'vcp_demo' });
        await useConnection('ana-id', 'vercel');
        await checkAt('2027-03-09T19:00:00Z');
        expect(outbox).toEqual([]);
        await checkAt('2027-03-09T20:30:00Z');
        await checkAt('2027-03-12T20:30:00Z');
        await checkAt('2027-03-20T21:00:00Z');
        replies[USER] = () => failure(403);
        await checkAt('2027-03-23T20:10:00Z');
        await checkAt('2027-03-23T21:10:00Z');
        expect(subjects()).toEqual([
          'El token de Vercel caduca en 14 días',
          'El token de Vercel caduca en 3 días',
          'El token de Vercel ha caducado',
        ]);
        expect(outbox[0]?.text).toContain('Caduca: 23 mar 2027');
        expect(outbox[0]?.text).toContain('En uso: Web');
        expect(outbox[2]?.text).toContain('Caducó: Hoy, 21:00');
        expect(outbox[2]?.text).toContain(`${ORIGIN}/connections/vercel/token`);
      });

      it('do not warn about the days a new token was made for', async () => {
        clock.now = new Date('2027-03-16T20:00:00Z');
        const ana = await signedIn('ana');
        await ana.put('/connections/vercel/token', { token: 'vcp_semana' });
        await checkAt('2027-03-16T21:00:00Z');
        expect(outbox).toEqual([]);
        await checkAt('2027-03-20T21:00:00Z');
        expect(subjects()).toEqual(['El token de Vercel caduca en 3 días']);
      });

      it('tell once about every loss of access, unless told not to', async () => {
        const ana = await signedIn('ana');
        await ana.put('/connections/vercel/token', { token: 'vcp_demo' });
        const cut = async () => {
          replies[USER] = () => failure(403);
          later(1);
          await checkOldestConnection(services);
          later(1);
          await checkOldestConnection(services);
          replies[USER] = { user: { username: 'ana' } };
          later(1);
          await checkOldestConnection(services);
        };
        await cut();
        expect(subjects()).toEqual(['Nexus ha perdido el acceso a Vercel']);
        await cut();
        expect(outbox).toHaveLength(2);

        const { body } = await ana.get('/alerts');
        await ana.put('/alerts', { ...body, connections: false });
        await cut();
        expect(outbox).toHaveLength(2);
      });
    });

    it('keep a new token when the old one was being checked', async () => {
      const ana = await signedIn('ana');
      await ana.put('/connections/vercel/token', { token: 'vcp_demo' });
      later(1);
      replies[USER] = async ({ headers }: Call) => {
        if (headers.get('authorization') === 'Bearer vcp_nuevo')
          return { user: { username: 'ana' } };
        await ana.put('/connections/vercel/token', { token: 'vcp_nuevo' });
        return failure(403);
      };
      await checkOldestConnection(services);
      expect(await vercelIn(ana)).not.toHaveProperty('lostAccess');
    });
  });

  it('cannot be removed or swapped while a component uses them', async () => {
    let owner = 'Ana';
    Object.assign(replies, {
      'GET https://api.render.com/v1/owners': () => [{ owner: { name: owner }, cursor: 'a' }],
      'GET https://api.render.com/v1/services': ['a', 'b'].map((id) => ({
        cursor: id,
        service: { id: `srv-${id}`, name: id, type: 'web_service' },
      })),
    });
    const ana = await signedIn('ana');
    await ana.put('/connections/render', { token: 'rnd_demo' });
    await useConnection('ana-id', 'render');

    expect((await ana.get('/connections/render')).body).toEqual({
      provider: 'render',
      account: 'Ana',
      services: 2,
      inUse: [{ component: 'Web', project: 'Tienda' }],
    });
    replies['GET https://api.render.com/v1/services'] = () => failure(401);
    expect((await ana.get('/connections/render')).body).toEqual({
      provider: 'render',
      account: 'Ana',
      inUse: [{ component: 'Web', project: 'Tienda' }],
      lostAccess: true,
    });
    const inUse = { status: 409, body: { code: 'connectionInUse' } };
    expect(await ana.delete('/connections/render')).toMatchObject(inUse);
    expect((await ana.put('/connections/render', { token: 'rnd_nueva' })).status).toBe(200);
    owner = 'Otra';
    expect(await ana.put('/connections/render', { token: 'rnd_otra' })).toMatchObject(inUse);
  });

  describe('to npm', () => {
    const packagesOf = (account: string) =>
      `GET https://registry.npmjs.org/-/org/${account}/package`;

    beforeEach(() => {
      Object.assign(replies, {
        [packagesOf('ana')]: { 'left-pad': 'write', '@tienda/ui': 'write' },
        [packagesOf('tienda')]: { '@tienda/ui': 'write', '@tienda/iconos': 'write' },
        [packagesOf('nadie')]: () => failure(404),
      });
    });

    const connect = (browser: Browser, account: string) =>
      browser.put('/connections/npm', { account });

    it('need no credential and join a user with its organizations', async () => {
      const ana = await signedIn('ana');
      expect((await ana.get('/connections/npm')).status).toBe(404);
      expect((await ana.get('/connections/npm/packages')).status).toBe(404);
      expect((await connect(ana, 'nadie')).status).toBe(404);
      expect((await connect(ana, '../user')).status).toBe(400);
      expect((await connect(ana, 'ana')).status).toBe(200);
      clock.now = new Date(clock.now.getTime() + 1000);
      expect((await connect(ana, '@Tienda')).status).toBe(200);
      expect(await connect(ana, 'tienda')).toMatchObject({
        status: 409,
        body: { code: 'nameTaken' },
      });

      expect((await ana.get('/connections')).body.at(-1)).toEqual({
        provider: 'npm',
        account: 'ana',
        accounts: 2,
      });
      expect((await ana.get('/connections/npm')).body).toEqual({
        provider: 'npm',
        libraries: 3,
        npmAccounts: [
          { name: 'ana', libraries: 1, inUse: [], key: null },
          { name: 'tienda', libraries: 2, inUse: [], key: null },
        ],
      });
      expect((await ana.get('/connections/npm/packages')).body).toEqual([
        { account: 'ana', packages: ['left-pad'] },
        { account: 'tienda', packages: ['@tienda/ui', '@tienda/iconos'] },
      ]);
    });

    describe('with the key for new packages', () => {
      const whoami = 'GET https://registry.npmjs.org/-/whoami';
      const save = (browser: Browser, key: string, account = 'tienda') =>
        browser.put(`/connections/npm/${account}/key`, { key });
      const keyOf = async (browser: Browser) =>
        (await browser.get('/connections/npm')).body.npmAccounts[0].key;

      it('keeps only what npm accepts and never shows it again', async () => {
        const ana = await signedIn('ana');
        await connect(ana, 'tienda');
        replies[whoami] = ({ headers }: Call) =>
          headers.get('authorization') === 'Bearer npm_buena' ? { username: 'ana' } : failure(401);

        expect(await save(ana, 'npm_mala')).toMatchObject({
          status: 502,
          body: { code: 'providerRejected', reason: 'credentials' },
        });
        expect(await keyOf(ana)).toBeNull();
        expect((await save(ana, 'npm_buena', 'otra')).status).toBe(404);
        expect((await save(ana, 'npm_buena')).status).toBe(204);
        expect(await keyOf(ana)).toEqual({ savedAt: clock.now.toISOString(), accepted: true });

        replies[whoami] = () => failure(503);
        expect(await keyOf(ana)).toMatchObject({ accepted: null });
        replies[whoami] = () => failure(401);
        expect(await keyOf(ana)).toMatchObject({ accepted: false });
      });

      it('belongs to its user and needs a recent identity', async () => {
        const ana = await signedIn('ana');
        await connect(ana, 'tienda');
        replies[whoami] = { username: 'ana' };
        expect((await save(await signedIn('eva'), 'npm_buena')).status).toBe(404);
        clock.now = new Date(clock.now.getTime() + 13 * 60 * 60_000);
        expect((await save(ana, 'npm_buena')).body.code).toBe('confirmationRequired');
      });
    });

    it('go on with the accounts that answer', async () => {
      const ana = await signedIn('ana');
      await connect(ana, 'ana');
      clock.now = new Date(clock.now.getTime() + 1000);
      await connect(ana, 'tienda');
      replies[packagesOf('tienda')] = () => failure(500);
      expect((await ana.get('/connections/npm/packages')).body).toEqual([
        { account: 'ana', packages: ['left-pad', '@tienda/ui'] },
        { account: 'tienda', packages: null },
      ]);
      replies[packagesOf('ana')] = () => failure(429);
      expect(await ana.get('/connections/npm/packages')).toMatchObject({
        status: 502,
        body: { code: 'providerRejected' },
      });
    });

    it('are removed one by one or all together', async () => {
      const ana = await signedIn('ana');
      for (const account of ['ana', 'tienda']) await connect(ana, account);
      expect((await ana.send('DELETE', '/connections/npm/otra')).status).toBe(404);
      expect((await ana.send('DELETE', '/connections/npm/ana')).status).toBe(204);
      expect((await ana.get('/connections')).body.at(-1)).toMatchObject({ account: 'tienda' });
      await connect(ana, 'ana');
      expect((await ana.send('DELETE', '/connections/npm')).status).toBe(204);
      expect((await ana.get('/connections')).body.at(-1)).toEqual({
        provider: 'npm',
        account: null,
      });
    });

    it('keep the account connected before there could be several', async () => {
      const ana = await signedIn('ana');
      await connect(ana, 'tienda');
      await services.database.update(connections).set({ id: 'npm' });
      expect((await connect(ana, 'tienda')).body.code).toBe('nameTaken');
      const { id } = (await ana.post('/projects', { name: 'Tienda' })).body;
      const library = { target: 'npm', packages: ['@tienda/ui'] };
      expect((await ana.post(`/projects/${id}/components`, library)).status).toBe(201);
      for (const path of ['/connections/npm', '/connections/npm/tienda']) {
        expect((await ana.send('DELETE', path)).body.code).toBe('connectionInUse');
      }
      expect((await ana.get('/connections/npm')).body.npmAccounts).toEqual([
        {
          name: 'tienda',
          libraries: 2,
          inUse: [{ component: 'ui', project: 'Tienda' }],
          key: null,
        },
      ]);
    });
  });

  it('tells a temporary limit of GitHub from a missing permission', () => {
    const answer = (headers: HeadersInit) => rejection(new Response('', { status: 403, headers }));
    expect(answer({ 'retry-after': '60' }).details.reason).toBe('quota');
    expect(answer({ 'x-ratelimit-remaining': '0' }).details.reason).toBe('quota');
    expect(answer({ 'x-ratelimit-remaining': '4999' }).details.reason).toBe('permissions');
  });

  it.each([
    [401, 'credentials'],
    [429, 'quota'],
    [500, 'unreachable'],
  ])('explain a %s from the provider', async (status, reason) => {
    replies['GET https://api.render.com/v1/owners'] = () => failure(status);
    const ana = await signedIn('ana');
    expect(await ana.put('/connections/render', { token: 'rnd_demo' })).toMatchObject({
      status: 502,
      body: { code: 'providerRejected', reason },
    });
  });
});
