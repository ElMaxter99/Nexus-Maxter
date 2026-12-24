import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { openSession } from '../src/auth/sessions';
import { components, connections, integrations, projects } from '../src/db/schema';
import { encodeBase64 } from '../src/security/encoding';
import type { Services } from '../src/services';
import { addUser, Browser, createTestServices, ORIGIN } from './support';

type Call = { method: string; url: string; headers: Headers; body: string };
type Reply = unknown | ((call: Call) => unknown);

let services: Services;
let clock: { now: Date };
let settled: () => Promise<unknown>;
let calls: Call[];
let replies: Record<string, Reply>;
let privateKey: string;

const VERCEL_TOKEN = 'POST https://api.vercel.com/v2/oauth/access_token';
const vercelSettings = { slug: 'nexus', clientId: 'oac_demo', clientSecret: 'secreto' };
const aProject = (number: number) => ({ id: `prj_${number}`, name: `web-${number}` });
const failure = (status: number, body: object = {}) => Response.json(body, { status });

async function signedIn(username: string, role: 'user' | 'superadmin' = 'user') {
  const id = await addUser(services, username, { role, status: 'active', secondFactor: 'app' });
  const { token } = await openSession(services, id, 'active', 'password', {
    device: 'Mac, Chrome',
    place: null,
  });
  const browser = new Browser(services);
  browser.useToken(token);
  return browser;
}

async function pem(kind: 'pkcs1' | 'pkcs8') {
  const pair = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      hash: 'SHA-256',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
    },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const pkcs8 = new Uint8Array(
    (await crypto.subtle.exportKey('pkcs8', pair.privateKey)) as ArrayBuffer,
  );
  const [label, bytes] =
    kind === 'pkcs8' ? ['PRIVATE KEY', pkcs8] : ['RSA PRIVATE KEY', pkcs8.slice(26)];
  const lines = encodeBase64(bytes as Uint8Array).match(/.{1,64}/g) ?? [];
  const text = `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`;
  return { text, publicKey: pair.publicKey };
}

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
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const call = {
      method,
      url: input,
      headers: new Headers(init.headers),
      body: String(init.body ?? ''),
    };
    calls.push(call);
    const reply = replies[`${method} ${input.split('?')[0]}`];
    if (reply === undefined) throw new TypeError(`Unexpected ${method} ${input}`);
    const answer = typeof reply === 'function' ? reply(call) : reply;
    return answer instanceof Response ? answer.clone() : Response.json(answer);
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('integrations', () => {
  it('are checked, saved and shown without secrets', async () => {
    gitHubAnswers();
    const admin = await signedIn('root', 'superadmin');
    expect((await admin.get('/admin/integrations')).body).toEqual([
      { provider: 'github', configured: false },
      { provider: 'vercel', configured: false },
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
    const inUse = { status: 409, body: { code: 'connectionInUse' } };
    expect(await ana.delete('/connections/render')).toMatchObject(inUse);
    expect((await ana.put('/connections/render', { token: 'rnd_nueva' })).status).toBe(200);
    owner = 'Otra';
    expect(await ana.put('/connections/render', { token: 'rnd_otra' })).toMatchObject(inUse);
  });

  it('read npm without a credential', async () => {
    Object.assign(replies, {
      'GET https://registry.npmjs.org/-/org/tienda/package': { '@tienda/ui': 'write' },
      'GET https://registry.npmjs.org/-/org/nadie/package': () => failure(404),
    });
    const ana = await signedIn('ana');
    expect((await ana.put('/connections/npm', { account: 'nadie' })).status).toBe(404);
    expect((await ana.put('/connections/npm', { account: '../user' })).status).toBe(400);
    expect((await ana.put('/connections/npm', { account: '@Tienda' })).status).toBe(200);
    expect((await ana.get('/connections/npm')).body).toEqual({
      provider: 'npm',
      account: 'tienda',
      inUse: [],
      libraries: 1,
    });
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
