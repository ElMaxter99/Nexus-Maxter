import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { openSession } from '../src/auth/sessions';
import {
  activity,
  autoDeployPauses,
  components,
  connections,
  deployments,
  environments,
  integrations,
  operations,
  projects,
} from '../src/db/schema';
import { findOperation, refreshRunning, startDeployment } from '../src/operations/operations';
import { runScheduledWork } from '../src/scheduled-work';
import { deploymentGateway } from '../src/schedules/gateway';
import { encodeBase64 } from '../src/security/encoding';
import type { Services } from '../src/services';
import { configurationRepository, spec } from './configuration-repository';
import {
  addUser,
  Browser,
  captureResend,
  configureMail,
  createTestServices,
  type Mail,
} from './support';

type Call = { method: string; url: string; body: Record<string, unknown> };
type Reply = unknown | ((call: Call) => unknown);

const REPO = 'https://api.github.com/repos/demo/api';
const VERCEL = 'https://api.vercel.com';
const RENDER = 'https://api.render.com/v1/services/srv_1';
const NEW = 'a'.repeat(40);
const OLD = 'b'.repeat(40);
const OLDER = 'c'.repeat(40);
const failure = (status: number, body: object = {}) => Response.json(body, { status });

let services: Services;
let clock: { now: Date };
let calls: Call[];
let replies: Record<string, Reply>;
let privateKey: string;
let browser: Browser;
let userId: string;

const wait = (milliseconds: number) => {
  clock.now = new Date(clock.now.getTime() + milliseconds);
};
const sent = (key: string) =>
  calls.filter(({ method, url }) => `${method} ${url.split('?')[0]}` === key);

async function createKey() {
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
  const bytes = (await crypto.subtle.exportKey('pkcs8', pair.privateKey)) as ArrayBuffer;
  return `-----BEGIN PRIVATE KEY-----\n${encodeBase64(new Uint8Array(bytes))}\n-----END PRIVATE KEY-----`;
}

async function connect(provider: 'github' | 'vercel' | 'render', credential: object) {
  await services.database.insert(connections).values({
    userId,
    id: provider,
    provider,
    account: 'demo',
    encryptedCredential: await services.cipher.encrypt(JSON.stringify(credential), {
      userId,
      connectionId: provider,
    }),
    createdAt: clock.now,
  });
}

async function addComponent(
  target: 'server' | 'vercel' | 'render',
  names: ('pre' | 'pro')[] = ['pre', 'pro'],
) {
  await services.database.insert(components).values({
    userId,
    id: 'api',
    projectId: 'shop',
    name: 'API',
    repository: 'demo/api',
    target,
    connectionId: target === 'server' ? 'github' : target,
    externalId: { server: null, vercel: 'prj_1', render: 'srv_1' }[target],
    createdAt: clock.now,
  });
  for (const name of names) {
    await services.database.insert(environments).values({
      userId,
      componentId: 'api',
      name,
      branch: name === 'pre' ? 'develop' : 'main',
      url: `https://${name}.example.com`,
      ...(target === 'server' && {
        workflow: `deploy-${name}.yml`,
        workflowInput: name === 'pre' ? 'ref' : 'tag',
        workflowAccepts: name === 'pre' ? ('ref' as const) : ('tag' as const),
      }),
      ...(name === 'pro' && { deployedCommit: OLD, deployedVersion: 'v1.29.3' }),
    });
  }
}

async function addDeployments(environment: 'pre' | 'pro', commits: string[]) {
  await services.database.insert(deployments).values(
    commits.map((commit, index) => ({
      userId,
      componentId: 'api',
      environment,
      externalId: `${environment}_${index + 1}`,
      number: index + 1,
      version: `v1.${index}.0`,
      commit,
      title: `Cambio ${index + 1}`,
      status: 'succeeded' as const,
      createdAt: new Date(clock.now.getTime() - (commits.length - index) * 86_400_000),
    })),
  );
}

const readEnvironment = async (name: 'pre' | 'pro') =>
  (
    await services.database
      .select()
      .from(environments)
      .where(and(eq(environments.userId, userId), eq(environments.name, name)))
  )[0];

const deploy = (environment: 'pre' | 'pro', more: object = {}) =>
  browser.post('/components/api/deployments', {
    environment,
    ...(environment === 'pro' && { confirmation: 'PRO' }),
    ...more,
  });

const goBack = (returnTo: string) => deploy('pro', { returnTo });

const follow = async (operationId: string) => {
  wait(3_000);
  return (await browser.get(`/operations/${operationId}`)).body;
};

const run = (changes: object = {}) => ({
  id: 77,
  status: 'completed',
  conclusion: 'success',
  run_attempt: 1,
  html_url: 'https://github.com/demo/api/actions/runs/77',
  ...changes,
});
const job = (id: number, name: string, status: string, conclusion: string | null = null) => ({
  id,
  name,
  status,
  conclusion,
  started_at: '2026-12-23T20:00:00Z',
  completed_at: conclusion ? '2026-12-23T20:01:00Z' : null,
});
const change = (sha: string, message: string, ...parents: string[]) => ({
  sha,
  commit: { message },
  parents: parents.map((parent) => ({ sha: parent })),
});

const greenCi = { path: '.github/workflows/ci.yml', status: 'completed', conclusion: 'success' };

beforeEach(async () => {
  ({ services, clock } = await createTestServices(await createTestDatabase()));
  privateKey ??= await createKey();
  userId = await addUser(services, 'ana', { status: 'active', secondFactor: 'app' });
  const { token } = await openSession(services, userId, 'active', 'password', {
    device: 'Mac, Chrome',
    place: null,
  });
  browser = new Browser(services);
  browser.useToken(token);
  await services.database.insert(integrations).values({
    provider: 'github',
    encryptedConfiguration: await services.cipher.encrypt(
      JSON.stringify({ appId: '1', slug: 'nexus', clientId: 'x', clientSecret: 'x', privateKey }),
      { use: 'githubIntegration' },
    ),
    updatedAt: clock.now,
  });
  await services.database
    .insert(projects)
    .values({ userId, id: 'shop', name: 'Tienda', createdAt: clock.now });
  await connect('github', { installations: [{ id: 1, account: 'demo', kind: 'personal' }] });
  await connect('vercel', { method: 'token', token: 'vercel-demo', teamId: 'team_1' });
  await connect('render', { token: 'render-demo' });

  calls = [];
  replies = {
    'POST https://api.github.com/app/installations/1/access_tokens': { token: 'ghs_demo' },
    'POST https://api.github.com/graphql': { data: { repository: null } },
    [`GET ${REPO}`]: { full_name: 'demo/api', private: true, default_branch: 'main' },
    [`GET ${REPO}/commits/v1.30.0`]: change(NEW, 'feat: avisos (#5)'),
    [`GET ${REPO}/commits/${NEW}`]: change(NEW, 'feat: avisos (#5)'),
    [`GET ${REPO}/commits/${OLDER}`]: change(OLDER, 'feat: mapa (#3)'),
    [`GET ${REPO}/commits/tags%2Fv1.30.0`]: change(NEW, 'feat: avisos (#5)'),
    [`GET ${REPO}/commits/tags%2Fv1.0.0`]: change(OLDER, 'feat: mapa (#3)'),
    [`GET ${REPO}/commits/tags%2F${NEW}`]: () => failure(422),
    [`GET ${REPO}/actions/runs`]: {
      workflow_runs: [
        greenCi,
        { path: '.github/workflows/ci.yml', status: 'completed', conclusion: 'failure' },
        { path: '.github/workflows/deploy-pro.yml', status: 'completed', conclusion: 'failure' },
      ],
    },
    [`GET ${REPO}/commits/${NEW}/check-runs`]: { check_runs: [] },
    [`GET ${REPO}/commits/${NEW}/status`]: { state: 'pending', total_count: 0 },
    [`GET ${REPO}/actions/runners`]: { runners: [{ status: 'offline' }, { status: 'online' }] },
    [`GET ${REPO}/compare/${OLD}...${NEW}`]: {
      total_commits: 1,
      commits: [change(NEW, 'feat: avisos (#5)', OLD)],
    },
    [`GET ${REPO}/compare/${OLDER}...${OLD}`]: {
      total_commits: 1,
      commits: [change(OLD, 'fix: tildes (#4)', OLDER)],
    },
    [`POST ${REPO}/actions/workflows/deploy-pre.yml/dispatches`]: {
      workflow_run_id: 77,
      html_url: 'https://github.com/demo/api/actions/runs/77',
    },
    [`POST ${REPO}/actions/workflows/deploy-pro.yml/dispatches`]: {
      workflow_run_id: 78,
      html_url: 'https://github.com/demo/api/actions/runs/78',
    },
    [`GET ${REPO}/actions/runs/77`]: run(),
    [`GET ${REPO}/actions/runs/78`]: run({ id: 78 }),
    [`GET ${REPO}/actions/runs/77/jobs`]: { jobs: [job(1, 'Desplegar', 'completed', 'success')] },
    [`GET ${REPO}/actions/runs/78/jobs`]: { jobs: [job(2, 'Desplegar', 'completed', 'success')] },
    'GET https://pro.example.com': () => new Response('ok'),
  };
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : {};
    const call = { method, url: input, body };
    calls.push(call);
    const reply = replies[`${method} ${input.split('?')[0]}`];
    if (reply === undefined) throw new TypeError(`Unexpected ${method} ${input}`);
    const answer = typeof reply === 'function' ? reply(call) : reply;
    return answer instanceof Response ? answer.clone() : Response.json(answer);
  });
});

afterEach(() => vi.unstubAllGlobals());

/** Published for PRE with a value for LOG_LEVEL alone. */
function publishConfiguration(spec: string) {
  const { replies: found, commits, head } = configurationRepository();
  const manifest = { format: 1, path: 'demo/api/pre', version: 1, files: {}, hidden: [] };
  commits.push({
    sha: '1'.repeat(40),
    author: 'ana',
    files: {
      ...head().files,
      'demo/api/pre/config.env': 'LOG_LEVEL=debug\n',
      'demo/api/pre/manifest.json': JSON.stringify({
        ...manifest,
        createdAt: '2026-12-23T20:00:00.000Z',
      }),
    },
  });
  const graphql = found['POST https://api.github.com/graphql'] as (call: object) => unknown;
  replies['POST https://api.github.com/graphql'] = (call: Call) =>
    graphql({ ...call, body: JSON.stringify(call.body) });
  replies[`GET ${REPO}/contents/nexus.yaml`] = ({ url }: Call) =>
    url.endsWith(`?ref=${NEW}`) ? new Response(spec) : failure(404);
}

describe('the variables of a version', () => {
  const plan = async () =>
    (await browser.post('/components/api/deployments/plan', { environment: 'pre', ref: NEW })).body;
  const configurationCheck = (checks: { name: string }[]) =>
    checks.find(({ name }) => name === 'configuration');

  beforeEach(() => addComponent('server'));

  it('stop it when one is missing', async () => {
    publishConfiguration(spec);
    const { ready, checks } = await plan();
    expect(ready).toBe(false);
    expect(configurationCheck(checks)).toEqual({
      name: 'configuration',
      status: 'failed',
      blocking: true,
      missing: ['ENCRYPTION_KEY', 'ORS_API_KEY'],
    });
    expect((await deploy('pre', { ref: NEW })).body).toEqual({ code: 'checksFailed' });
  });

  it('let it through when they are all there', async () => {
    publishConfiguration('version: 1\nservices: { api: { variables: { LOG_LEVEL: } } }\n');
    const { ready, checks } = await plan();
    expect(ready).toBe(true);
    expect(configurationCheck(checks)).toBeUndefined();
  });

  it('are not asked for until the first configuration is published', async () => {
    publishConfiguration(spec);
    const { replies: untouched } = configurationRepository();
    const graphql = untouched['POST https://api.github.com/graphql'] as (call: object) => unknown;
    replies['POST https://api.github.com/graphql'] = (call: Call) =>
      graphql({ ...call, body: JSON.stringify(call.body) });
    expect((await plan()).ready).toBe(true);
  });

  it('stop a scheduled deployment too', async () => {
    publishConfiguration(spec);
    const outcome = await deploymentGateway.start(
      services,
      {
        userId,
        componentId: 'api',
        environment: 'pre',
        ref: NEW,
        expectedCommit: NEW,
        requiresApproval: false,
        idempotencyKey: 'schedule:1:100',
      },
      async () => ({ kind: 'allowed' }),
    );
    expect(outcome).toEqual({ kind: 'blocked', blockers: ['notSupported'] });
    expect(await services.database.select().from(operations)).toHaveLength(0);
  });
});

describe('a plan', () => {
  it('compares the candidate with what is deployed and checks it', async () => {
    await addComponent('server');
    await addDeployments('pre', [NEW]);

    const { status, body } = await browser.post('/components/api/deployments/plan', {
      environment: 'pro',
      ref: 'v1.30.0',
    });

    expect(status).toBe(200);
    expect(body).toMatchObject({
      method: 'workflow',
      candidate: { commit: NEW, version: 'v1.30.0' },
      current: { commit: OLD, version: 'v1.29.3' },
      ready: true,
      changes: { direction: 'added', notes: { features: [{ title: 'Avisos', pullRequest: 5 }] } },
    });
    expect(
      body.checks.map((check: { name: string; status: string }) => [check.name, check.status]),
    ).toEqual([
      ['ci', 'passed'],
      ['version', 'passed'],
      ['workedInPre', 'passed'],
      ['server', 'passed'],
    ]);
  });

  it.each([
    ['ci', () => ({ [`GET ${REPO}/commits/${NEW}/status`]: { state: 'failure', total_count: 1 } })],
    ['ci', () => ({ [`GET ${REPO}/actions/runs`]: () => failure(500) })],
    ['workedInPre', () => ({})],
    ['server', () => ({ [`GET ${REPO}/actions/runners`]: { runners: [{ status: 'offline' }] } })],
  ])('blocks the launch when %s does not pass', async (name, answers) => {
    await addComponent('server');
    if (name !== 'workedInPre') await addDeployments('pre', [NEW]);
    Object.assign(replies, answers());

    const plan = await browser.post('/components/api/deployments/plan', {
      environment: 'pro',
      ref: 'v1.30.0',
    });
    expect(plan.body.ready).toBe(false);
    expect(await deploy('pro', { ref: 'v1.30.0' })).toMatchObject({
      status: 409,
      body: { code: 'checksFailed' },
    });
    expect(calls.some(({ url }) => url.endsWith('/dispatches'))).toBe(false);
  });

  it('takes the commit of the tag when a branch has the same name', async () => {
    await addComponent('server');
    await addDeployments('pre', [NEW]);
    replies[`GET ${REPO}/commits/v1.30.0`] = change(OLDER, 'feat: mapa (#3)');

    const { body } = await browser.post('/components/api/deployments/plan', {
      environment: 'pro',
      ref: 'v1.30.0',
    });

    expect(body).toMatchObject({ candidate: { commit: NEW, version: 'v1.30.0' }, ready: true });
  });

  it('does not go back to a version whose tag now has another commit', async () => {
    await addComponent('server');
    await addDeployments('pro', [OLDER, OLD]);
    replies[`GET ${REPO}/commits/tags%2Fv1.0.0`] = change(NEW, 'feat: avisos (#5)');

    expect(await goBack('pro_1')).toMatchObject({ status: 409, body: { code: 'checksFailed' } });
    expect(calls.some(({ url }) => url.endsWith('/dispatches'))).toBe(false);
  });

  it('offers the tags, newest first, or the commits of the branch', async () => {
    await addComponent('server');
    replies[`GET ${REPO}/tags`] = [
      { name: 'v1.9.0', commit: { sha: OLDER } },
      { name: 'v1.30.0', commit: { sha: NEW } },
      { name: 'latest', commit: { sha: NEW } },
    ];
    replies[`GET ${REPO}/commits`] = [
      { sha: NEW, commit: { message: 'feat: avisos (#5)\n\nMás detalle' } },
      { sha: OLD, commit: { message: 'fix: tildes (#4)' } },
    ];
    const path = '/components/api/deployments/versions';

    const tags = await browser.get(`${path}?environment=pro`);
    expect(tags.body.map(({ ref }: { ref: string }) => ref)).toEqual(['v1.30.0', 'v1.9.0']);
    expect((await browser.get(`${path}?environment=pre`)).body).toEqual([
      { ref: 'v1.30.0', version: 'v1.30.0', commit: NEW, title: 'feat: avisos (#5)' },
      { ref: OLD, version: null, commit: OLD, title: 'fix: tildes (#4)' },
    ]);
    expect((await browser.get(path)).status).toBe(400);
  });

  it('offers the production branch when any other branch goes to PRE', async () => {
    await addComponent('vercel');
    await services.database
      .update(environments)
      .set({ branch: null })
      .where(eq(environments.name, 'pre'));
    replies[`GET ${REPO}/tags`] = [];
    replies[`GET ${REPO}/commits`] = [{ sha: NEW, commit: { message: 'feat: avisos (#5)' } }];

    const { body } = await browser.get('/components/api/deployments/versions?environment=pre');

    expect(body).toEqual([{ ref: NEW, version: null, commit: NEW, title: 'feat: avisos (#5)' }]);
    expect(sent(`GET ${REPO}/commits`)[0]?.url).toContain('sha=main');
  });

  it('does not block when GitHub hides the server or there is no CI', async () => {
    await addComponent('server');
    replies[`GET ${REPO}/actions/runners`] = () => failure(403);
    replies[`GET ${REPO}/actions/runs`] = { workflow_runs: [] };

    const { body } = await browser.post('/components/api/deployments/plan', {
      environment: 'pre',
      ref: NEW,
    });

    expect(body.ready).toBe(true);
    expect(body.checks).toMatchObject([
      { name: 'ci', status: 'none' },
      { name: 'version', status: 'passed' },
      { name: 'server', status: 'unknown' },
    ]);
  });

  it('refuses a commit without a tag when the workflow needs one', async () => {
    await addComponent('server');
    await addDeployments('pre', [NEW]);

    expect((await deploy('pro', { ref: NEW })).body.code).toBe('checksFailed');
  });
});

describe('PRO', () => {
  it('needs the word and a recent identity', async () => {
    await addComponent('server');
    await addDeployments('pre', [NEW]);
    const request = { environment: 'pro', ref: 'v1.30.0' };

    expect((await browser.post('/components/api/deployments', request)).status).toBe(400);
    expect((await deploy('pro', { ref: 'v1.30.0', confirmation: 'pro' })).status).toBe(400);
    wait(13 * 60 * 60_000);
    expect((await deploy('pro', { ref: 'v1.30.0' })).body.code).toBe('confirmationRequired');
    expect(await services.database.select().from(operations)).toEqual([]);
  });

  it('is out of reach for another user and for a superadmin', async () => {
    await addComponent('server');
    const { body } = await deploy('pre', { ref: NEW });
    for (const role of ['user', 'superadmin'] as const) {
      const other = await addUser(services, `otro-${role}`, { role, status: 'active' });
      const { token } = await openSession(services, other, 'active', 'password', {
        device: 'Mac',
        place: null,
      });
      browser.useToken(token);
      const expected = role === 'user' ? 404 : 403;
      expect((await deploy('pro', { ref: 'v1.30.0' })).status).toBe(expected);
      expect((await browser.get(`/operations/${body.operationId}`)).status).toBe(expected);
      expect((await browser.post(`/operations/${body.operationId}/cancel`)).status).toBe(expected);
    }
  });
});

describe('a server deployment', () => {
  beforeEach(() => addComponent('server'));

  it('goes through PRE, waits for approval and reaches PRO', async () => {
    const outbox: Mail[] = [];
    await configureMail(services);
    replies['POST https://api.resend.com/emails'] = ({ body }: Call) =>
      captureResend(outbox)(null, { body: JSON.stringify(body) });
    await browser.put('/alerts', {
      proFailure: true,
      preFailure: true,
      approvalPending: true,
      success: true,
    });
    const started = await deploy('pre', { ref: 'v1.30.0' });
    expect(started.status).toBe(202);
    expect(sent(`POST ${REPO}/actions/workflows/deploy-pre.yml/dispatches`)[0]?.body).toEqual({
      ref: 'main',
      inputs: { ref: NEW },
      return_run_details: true,
    });

    replies[`GET ${REPO}/actions/runs/77`] = run({ status: 'in_progress', conclusion: null });
    replies[`GET ${REPO}/actions/runs/77/jobs`] = {
      jobs: [job(1, 'Compilar', 'completed', 'success'), job(2, 'Desplegar', 'in_progress')],
    };
    expect(await follow(started.body.operationId)).toMatchObject({
      status: 'running',
      stages: [
        { name: 'Compilar', status: 'succeeded' },
        { name: 'Desplegar', status: 'running' },
      ],
    });

    replies[`GET ${REPO}/actions/runs/77`] = run();
    expect(await follow(started.body.operationId)).toMatchObject({ status: 'succeeded' });
    expect(await readEnvironment('pre')).toMatchObject({
      deployedCommit: NEW,
      deployedVersion: 'v1.30.0',
      lastStatus: 'succeeded',
    });

    const { body } = await browser.get('/components/api/operations');
    const waiting = body.operations.find(({ status }: { status: string }) => status === 'waiting');
    expect(waiting).toMatchObject({ environment: 'pro', sourceId: started.body.operationId });
    expect((await browser.get(`/operations/${started.body.operationId}`)).body).toMatchObject({
      component: { id: 'api', target: 'server', repository: 'demo/api' },
      siteUrl: 'https://pre.example.com',
      needsApproval: true,
      nextId: waiting.id,
      source: null,
    });
    expect((await browser.get(`/operations/${waiting.id}`)).body).toMatchObject({
      nextId: null,
      needsApproval: false,
      source: { stages: [{ name: 'Compilar' }, { name: 'Desplegar' }] },
    });
    expect((await browser.post(`/operations/${waiting.id}/approve`, {})).status).toBe(400);
    const approval = { confirmation: 'PRO' };
    expect((await browser.post(`/operations/${waiting.id}/approve`, approval)).status).toBe(202);
    expect(sent(`POST ${REPO}/actions/workflows/deploy-pro.yml/dispatches`)[0]?.body).toMatchObject(
      { inputs: { tag: 'v1.30.0' } },
    );
    expect((await browser.post(`/operations/${waiting.id}/approve`, approval)).status).toBe(409);
    expect(await follow(waiting.id)).toMatchObject({
      status: 'succeeded',
      replacedVersion: 'v1.29.3',
    });
    expect(await readEnvironment('pro')).toMatchObject({ deployedVersion: 'v1.30.0' });
    expect(outbox.map(({ subject }) => subject)).toEqual([
      'PRO · Tienda · API espera tu aprobación',
      'PRE · Tienda · API está en PRE',
      'PRO · Tienda · API está en PRO',
    ]);
  });

  it('leaves PRO alone when it does not ask for approval', async () => {
    await services.database
      .update(environments)
      .set({ requiresApproval: false })
      .where(eq(environments.name, 'pro'));
    const { body } = await deploy('pre', { ref: 'v1.30.0' });
    expect(await follow(body.operationId)).toMatchObject({
      status: 'succeeded',
      needsApproval: false,
    });
    const list = await browser.get('/components/api/operations');
    expect(list.body.operations).toHaveLength(1);
  });

  it('can be rejected, and only once', async () => {
    const { body } = await deploy('pre', { ref: 'v1.30.0' });
    await follow(body.operationId);
    const list = await browser.get('/components/api/operations');
    const { id } = list.body.operations.find(
      ({ status }: { status: string }) => status === 'waiting',
    );

    expect((await browser.post(`/operations/${id}/reject`)).status).toBe(204);
    expect((await browser.post(`/operations/${id}/reject`)).status).toBe(409);
    const approval = { confirmation: 'PRO' };
    expect((await browser.post(`/operations/${id}/approve`, approval)).status).toBe(409);
  });

  it('does not start twice at once', async () => {
    const answers = await Promise.all([
      deploy('pre', { ref: NEW }),
      deploy('pre', { ref: NEW }),
      deploy('pre', { ref: NEW }),
    ]);

    expect(answers.map(({ status }) => status).sort()).toEqual([202, 409, 409]);
    expect(calls.filter(({ url }) => url.endsWith('/dispatches'))).toHaveLength(1);
  });

  it('is launched once per schedule', async () => {
    const request = {
      userId,
      componentId: 'api',
      environment: 'pre' as const,
      ref: NEW,
      trigger: 'schedule' as const,
      idempotencyKey: 'schedule:1:100',
    };
    const first = await startDeployment(services, request);
    const second = await startDeployment(services, request);

    expect(first.deduplicated).toBe(false);
    expect(second).toEqual({ operationId: first.operationId, deduplicated: true });
    expect(await findOperation(services, userId, 'schedule:1:100')).toBe(first.operationId);
    const waiting = await startDeployment(services, {
      ...request,
      idempotencyKey: 'schedule:1:200',
      requiresApproval: true,
    });
    expect(await follow(waiting.operationId)).toMatchObject({ status: 'waiting' });
    expect(calls.filter(({ url }) => url.endsWith('/dispatches'))).toHaveLength(1);
  });

  it('is launched on its date and the email tells what failed', async () => {
    await configureMail(services);
    const outbox: Mail[] = [];
    replies['POST https://api.resend.com/emails'] = ({ body }: Call) =>
      captureResend(outbox)(null, { body: JSON.stringify(body) });
    const { status } = await browser.post('/schedules', {
      componentId: 'api',
      environment: 'pre',
      release: { kind: 'branch', branch: NEW },
      date: '2026-12-24',
      time: '03:00',
      repeat: 'once',
      requireCi: true,
      requirePre: false,
      requireIdle: true,
      requireApproval: false,
    });
    expect(status).toBe(201);

    clock.now = new Date('2026-12-24T02:00:00Z');
    await runScheduledWork(services);
    expect(sent(`POST ${REPO}/actions/workflows/deploy-pre.yml/dispatches`)).toHaveLength(1);

    replies[`GET ${REPO}/actions/runs/77`] = run({ conclusion: 'failure' });
    replies[`GET ${REPO}/actions/runs/77/jobs`] = {
      jobs: [job(2, 'Pruebas', 'completed', 'failure')],
    };
    replies[`GET ${REPO}/actions/jobs/2/logs`] = () =>
      new Response(null, { status: 302, headers: { location: 'https://logs.example.com/2' } });
    replies['GET https://logs.example.com/2'] = () =>
      new Response('2026-12-23T20:00:01.1234567Z ##[error]not ok 413\n');
    wait(60_000);
    await runScheduledWork(services);
    wait(60_000);
    await runScheduledWork(services);

    const [operation] = await services.database.select().from(operations);
    expect(operation).toMatchObject({ status: 'failed', trigger: 'schedule' });
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.subject).toBe('PRE · Ha fallado Tienda · API');
    for (const text of ['Pruebas', 'not ok 413', `/operations/${operation?.id}`]) {
      expect(outbox[0]?.text).toContain(text);
    }
  });

  it('waits instead of launching when the scheduled checks are not ready', async () => {
    const judged: unknown[] = [];
    replies[`GET ${REPO}/actions/runners`] = { runners: [{ status: 'offline' }] };
    const outcome = await deploymentGateway.start(
      services,
      {
        userId,
        componentId: 'api',
        environment: 'pre',
        ref: NEW,
        expectedCommit: OLD,
        requiresApproval: false,
        idempotencyKey: 'schedule:1:100',
      },
      (facts) => {
        judged.push(facts);
        return { kind: 'waiting', blockers: ['serverOffline'] };
      },
    );
    expect(outcome).toEqual({ kind: 'waiting', blockers: ['serverOffline'] });
    expect(judged).toMatchObject([{ ci: 'passed', serverOffline: true, version: 'missing' }]);
    expect(await services.database.select().from(operations)).toEqual([]);
  });

  it('shows the log of the failed stage and repeats only what failed', async () => {
    const { body } = await deploy('pre', { ref: NEW });
    replies[`GET ${REPO}/actions/runs/77`] = run({ conclusion: 'failure' });
    replies[`GET ${REPO}/actions/runs/77/jobs`] = {
      jobs: [job(1, 'Compilar', 'completed', 'success'), job(2, 'Pruebas', 'completed', 'failure')],
    };
    expect(await follow(body.operationId)).toMatchObject({ status: 'failed' });
    expect(await readEnvironment('pre')).toMatchObject({
      deployedCommit: null,
      lastStatus: 'failed',
    });

    replies[`GET ${REPO}/actions/jobs/2/logs`] = () =>
      new Response(null, { status: 302, headers: { location: 'https://logs.example.com/2' } });
    replies['GET https://logs.example.com/2'] = () =>
      new Response(
        '2026-12-23T20:00:00.1234567Z ##[group]npm test\n2026-12-23T20:00:01.1234567Z not ok 413\n',
      );
    expect((await browser.get(`/operations/${body.operationId}/log`)).body.lines).toEqual([
      { text: 'npm test', failed: false },
      { text: 'not ok 413', failed: true },
    ]);

    replies[`POST ${REPO}/actions/runs/77/rerun-failed-jobs`] = () => failure(201);
    const again = await browser.post(`/operations/${body.operationId}/retry`, {});
    expect(again.status).toBe(202);
    expect(await follow(again.body.operationId)).toMatchObject({ status: 'running', attempt: 2 });
    replies[`GET ${REPO}/actions/runs/77`] = run({ run_attempt: 2 });
    expect(await follow(again.body.operationId)).toMatchObject({ status: 'succeeded' });
  });

  it('keeps the last known state when GitHub does not answer', async () => {
    const { body } = await deploy('pre', { ref: NEW });
    replies[`GET ${REPO}/actions/runs/77`] = () => failure(503);

    expect(await follow(body.operationId)).toMatchObject({
      status: 'running',
      staleReason: 'unreachable',
    });
  });

  it('frees the environment when it cannot be launched', async () => {
    const path = `POST ${REPO}/actions/workflows/deploy-pre.yml/dispatches`;
    const accepted = replies[path];
    replies[path] = () => failure(422);
    expect((await deploy('pre', { ref: NEW })).body).toEqual({
      code: 'providerRejected',
      reason: 'workflow',
    });
    replies[path] = accepted;
    expect((await deploy('pre', { ref: NEW })).status).toBe(202);
  });

  it('leaves its trace in the activity, with the result it had', async () => {
    const recorded = async () =>
      (await services.database.select().from(activity).orderBy(activity.createdAt)).map(
        ({ summary, status, device }) => ({ summary, status, device }),
      );
    const path = `POST ${REPO}/actions/workflows/deploy-pre.yml/dispatches`;
    const accepted = replies[path];
    replies[path] = () => failure(422);
    await deploy('pre', { ref: NEW });
    replies[path] = accepted;
    wait(1_000);
    const { operationId } = (await deploy('pre', { ref: NEW })).body;
    await follow(operationId);
    const failed = { summary: 'Desplegar Tienda · API aaaaaaa en PRE', device: 'iPhone, Safari' };
    expect(await recorded()).toEqual([
      { ...failed, status: 'failed' },
      { ...failed, status: 'succeeded' },
    ]);
  });

  it('is asked about at most every two seconds and also without anyone watching', async () => {
    const { body } = await deploy('pre', { ref: NEW });
    replies[`GET ${REPO}/actions/runs/77`] = run({ status: 'in_progress', conclusion: null });
    await follow(body.operationId);
    await browser.get(`/operations/${body.operationId}`);
    expect(sent(`GET ${REPO}/actions/runs/77`)).toHaveLength(1);

    replies[`GET ${REPO}/actions/runs/77`] = run();
    wait(5_000);
    await refreshRunning(services);
    expect((await browser.get(`/operations/${body.operationId}`)).body.status).toBe('succeeded');
  });

  it('goes back to an earlier version with its tag', async () => {
    await addDeployments('pro', [OLDER, OLD]);
    const plan = await browser.post('/components/api/deployments/plan', {
      environment: 'pro',
      returnTo: 'pro_1',
    });
    expect(plan.body).toMatchObject({
      kind: 'rollback',
      changes: { direction: 'removed', notes: { fixes: [{ title: 'Tildes' }] } },
    });

    expect((await goBack('pro_1')).status).toBe(202);
    expect(sent(`POST ${REPO}/actions/workflows/deploy-pro.yml/dispatches`)[0]?.body).toMatchObject(
      { inputs: { tag: 'v1.0.0' } },
    );
    expect((await goBack('pro_2')).status).toBe(409);
  });
});

describe('what is under way', () => {
  const underWay = async (from = 'projects/shop') => (await browser.get(`/${from}/activity`)).body;

  it('says how far a deployment is and how long they usually take', async () => {
    await addComponent('server');
    expect(await underWay()).toEqual([]);
    const { body } = await deploy('pre', { ref: NEW });
    await follow(body.operationId);
    await services.database
      .update(operations)
      .set({ finishedAt: new Date(clock.now.getTime() + 87_000) });
    wait(600_000);

    replies[`GET ${REPO}/actions/runs/77`] = run({ status: 'in_progress', conclusion: null });
    replies[`GET ${REPO}/actions/runs/77/jobs`] = {
      jobs: [job(1, 'Compilar', 'completed', 'success'), job(2, 'Desplegar', 'in_progress')],
    };
    const again = (await deploy('pre', { ref: NEW })).body.operationId;
    const startedAt = clock.now.toISOString();
    wait(3_000);
    const [ongoing] = await underWay();
    expect(ongoing).toMatchObject({
      componentId: 'api',
      id: again,
      environment: 'pre',
      kind: 'deploy',
      status: 'running',
      commit: NEW,
      stages: [{ status: 'succeeded' }, { status: 'running' }],
      startedAt,
      usual: 90,
    });
    expect(await underWay('components/api')).toMatchObject([
      ongoing,
      { environment: 'pro', status: 'waiting', commit: NEW },
    ]);

    replies[`GET ${REPO}/actions/runs/77`] = run();
    wait(3_000);
    expect(await underWay()).toMatchObject([
      { environment: 'pro', status: 'waiting', commit: NEW, usual: null },
    ]);
  });

  it('includes what waits for approval', async () => {
    await addComponent('server');
    const waiting = await startDeployment(services, {
      userId,
      componentId: 'api',
      environment: 'pro',
      ref: 'v1.30.0',
      requiresApproval: true,
    });
    expect(await underWay()).toMatchObject([
      { id: waiting.operationId, status: 'waiting', version: 'v1.30.0', usual: null },
    ]);
  });

  it('includes what was launched outside Nexus in the other environment', async () => {
    await addComponent('server');
    replies[`GET ${REPO}/actions/runs/77`] = run({ status: 'in_progress', conclusion: null });
    const { body } = await deploy('pre', { ref: NEW });
    await services.database.insert(deployments).values({
      userId,
      componentId: 'api',
      environment: 'pro',
      externalId: '99',
      commit: OLD,
      title: 'Avisos',
      status: 'running',
      createdAt: clock.now,
    });
    await services.database
      .update(environments)
      .set({ lastStatus: 'running', attemptedAt: clock.now })
      .where(eq(environments.name, 'pro'));
    expect(await underWay()).toMatchObject([
      { id: body.operationId, environment: 'pre' },
      { id: null, environment: 'pro', commit: OLD },
    ]);
  });

  it('includes what was launched outside Nexus, and admits when its provider does not answer', async () => {
    await addComponent('vercel');
    await addDeployments('pro', [OLD]);
    await services.database.insert(deployments).values({
      userId,
      componentId: 'api',
      environment: 'pro',
      externalId: 'dpl_9',
      commit: NEW,
      title: 'Avisos',
      status: 'running',
      createdAt: clock.now,
    });
    const change = (changes: object) =>
      services.database
        .update(environments)
        .set({ lastStatus: 'running', attemptedAt: clock.now, ...changes })
        .where(eq(environments.name, 'pro'));
    await change({});
    expect(await underWay()).toMatchObject([
      { componentId: 'api', id: null, status: 'running', commit: NEW, number: 2, stages: [] },
    ]);
    expect(calls).toEqual([]);

    wait(60_000);
    expect(await underWay()).toEqual([{ componentId: 'api', status: 'unknown' }]);
    expect(calls).not.toEqual([]);

    await change({ lastStatus: 'succeeded', checkFailure: null });
    expect(await underWay()).toEqual([]);
  });
});

describe('Vercel', () => {
  const project = (production: string, changes: object = {}) => ({
    name: 'web',
    autoAssignCustomDomains: true,
    targets: { production: { id: production } },
    lastAliasRequest: null,
    ...changes,
  });

  beforeEach(async () => {
    replies[`GET ${REPO}/actions/runs`] = { workflow_runs: [greenCi] };
    await addComponent('vercel');
    await addDeployments('pre', [NEW]);
    await addDeployments('pro', [OLDER, 'd'.repeat(40), OLD]);
  });

  it('builds a preview for PRO and waits for the domain and the site', async () => {
    replies[`GET ${VERCEL}/v9/projects/prj_1`] = project('pro_3');
    replies[`POST ${VERCEL}/v13/deployments`] = { id: 'dpl_new', readyState: 'QUEUED' };
    replies[`GET ${VERCEL}/v13/deployments/dpl_new`] = { id: 'dpl_new', readyState: 'BUILDING' };
    const { body } = await deploy('pro', { ref: NEW });
    expect(sent(`POST ${VERCEL}/v13/deployments`)[0]?.body).toEqual({
      name: 'web',
      project: 'prj_1',
      target: 'production',
      deploymentId: 'pre_1',
    });
    const stages = async () =>
      (await follow(body.operationId)).stages.map(({ status }: { status: string }) => status);
    expect(await stages()).toEqual(['running', 'waiting', 'waiting']);

    replies[`GET ${VERCEL}/v13/deployments/dpl_new`] = { id: 'dpl_new', readyState: 'READY' };
    expect(await stages()).toEqual(['succeeded', 'running', 'waiting']);

    replies[`GET ${VERCEL}/v9/projects/prj_1`] = project('dpl_new');
    replies['GET https://pro.example.com'] = () => new Response('', { status: 503 });
    expect(await stages()).toEqual(['succeeded', 'succeeded', 'running']);
    replies['GET https://pro.example.com'] = () => new Response('', { status: 401 });
    expect(await follow(body.operationId)).toMatchObject({ status: 'succeeded' });
    expect(await readEnvironment('pro')).toMatchObject({ deployedCommit: NEW });
  });

  it('returns at once to the previous version and can resume automatic deploys', async () => {
    replies[`POST ${VERCEL}/v1/projects/prj_1/rollback/pro_2`] = () => failure(201);
    replies[`GET ${VERCEL}/v9/projects/prj_1`] = project('pro_2');
    const { body } = await goBack('pro_2');
    expect(await follow(body.operationId)).toMatchObject({ status: 'succeeded', kind: 'rollback' });
    expect((await browser.get('/components/api/operations')).body.autoDeployPaused).toBe(true);

    replies[`PATCH ${VERCEL}/v9/projects/prj_1`] = {};
    expect((await browser.post('/components/api/auto-deploy/resume')).status).toBe(204);
    expect(sent(`PATCH ${VERCEL}/v9/projects/prj_1`)[0]?.body).toEqual({
      autoAssignCustomDomains: true,
    });
    expect((await browser.get('/components/api/operations')).body.autoDeployPaused).toBe(false);
  });

  it('calls the versions without a tag by their number', async () => {
    await configureMail(services);
    const outbox: Mail[] = [];
    replies['POST https://api.resend.com/emails'] = ({ body }: Call) =>
      captureResend(outbox)(null, { body: JSON.stringify(body) });
    await browser.put('/alerts', {
      proFailure: true,
      preFailure: true,
      approvalPending: true,
      success: true,
    });
    await services.database.update(deployments).set({ version: null });
    await services.database
      .update(environments)
      .set({ deployedVersion: null, deployedId: 'pro_3' });
    const plan = async (request: object) =>
      (await browser.post('/components/api/deployments/plan', { environment: 'pro', ...request }))
        .body.candidate.number;
    expect(await plan({ ref: NEW })).toBe(4);
    expect(await plan({ returnTo: 'pro_1' })).toBe(1);

    replies[`GET ${VERCEL}/v9/projects/prj_1`] = project('dpl_new');
    replies[`POST ${VERCEL}/v13/deployments`] = { id: 'dpl_new', readyState: 'QUEUED' };
    replies[`GET ${VERCEL}/v13/deployments/dpl_new`] = { id: 'dpl_new', readyState: 'READY' };
    const { body } = await deploy('pro', { ref: NEW });
    const [running] = (await browser.get('/components/api/operations')).body.operations;
    expect(running).toMatchObject({ status: 'running', number: 4, replacedNumber: 3 });
    await follow(body.operationId);
    expect(await follow(body.operationId)).toMatchObject({
      status: 'succeeded',
      number: 4,
      replacedNumber: 3,
    });
    wait(60_000);
    await runScheduledWork(services);
    expect(outbox[0]?.text).toContain('N.º 4');
    expect(outbox[0]?.text).toContain('N.º 3');
  });

  it('rebuilds an older version and promotes it if domains are paused', async () => {
    replies[`GET ${VERCEL}/v9/projects/prj_1`] = project('pro_3', {
      autoAssignCustomDomains: false,
    });
    replies[`POST ${VERCEL}/v13/deployments`] = { id: 'dpl_again', readyState: 'QUEUED' };
    replies[`GET ${VERCEL}/v13/deployments/dpl_again`] = { id: 'dpl_again', readyState: 'READY' };
    replies[`POST ${VERCEL}/v10/projects/prj_1/promote/dpl_again`] = () => failure(202);
    const { body } = await goBack('pro_1');
    expect(sent(`POST ${VERCEL}/v13/deployments`)[0]?.body).toMatchObject({
      gitSource: { type: 'github', org: 'demo', repo: 'api', ref: 'main', sha: OLDER },
    });
    await follow(body.operationId);
    await follow(body.operationId);
    expect(sent(`POST ${VERCEL}/v10/projects/prj_1/promote/dpl_again`)).toHaveLength(1);

    replies[`GET ${VERCEL}/v9/projects/prj_1`] = project('dpl_again');
    replies[`PATCH ${VERCEL}/v9/projects/prj_1`] = {};
    expect(await follow(body.operationId)).toMatchObject({ status: 'succeeded' });
    expect(sent(`PATCH ${VERCEL}/v9/projects/prj_1`)[0]?.body).toEqual({
      autoAssignCustomDomains: false,
    });
  });

  it('explains that the plan does not allow it', async () => {
    replies[`POST ${VERCEL}/v1/projects/prj_1/rollback/pro_2`] = () => failure(402);

    expect((await goBack('pro_2')).body).toEqual({ code: 'providerRejected', reason: 'plan' });

    replies[`GET ${VERCEL}/v9/projects/prj_1`] = project('pro_3');
    replies[`POST ${VERCEL}/v13/deployments`] = { id: 'dpl_again', readyState: 'QUEUED' };
    const { status } = await deploy('pro', { returnTo: 'pro_2', rebuild: true });
    expect(status).toBe(202);
    expect(sent(`POST ${VERCEL}/v13/deployments`)).toHaveLength(1);
  });
});

describe('Render', () => {
  const service = (changes: object = {}) => ({
    ownerId: 'tea_1',
    autoDeployTrigger: 'checksPass',
    serviceDetails: { plan: 'starter' },
    ...changes,
  });
  const deployed = (status: string) => ({
    id: 'dep_1',
    status,
    createdAt: clock.now.toISOString(),
    commit: { id: NEW },
  });

  beforeEach(async () => {
    replies[`GET ${REPO}/actions/runs`] = { workflow_runs: [greenCi] };
    await addComponent('render', ['pro']);
    await addDeployments('pro', [OLDER, OLD]);
    replies[`GET ${RENDER}`] = service();
    replies[`PATCH ${RENDER}`] = {};
  });

  it('deploys a commit, even when Render leaves it in the queue', async () => {
    replies[`POST ${RENDER}/deploys`] = () => new Response(null, { status: 202 });
    replies[`GET ${RENDER}/deploys`] = [{ deploy: deployed('queued') }];
    replies[`GET ${RENDER}/deploys/dep_1`] = deployed('update_in_progress');
    const { body } = await deploy('pro', { ref: 'v1.30.0' });
    expect(sent(`POST ${RENDER}/deploys`)[0]?.body).toEqual({ commitId: NEW });
    expect(await follow(body.operationId)).toMatchObject({
      externalId: 'dep_1',
      stages: [{ status: 'succeeded' }, { status: 'running' }, { status: 'waiting' }],
    });
    replies[`GET ${RENDER}/deploys/dep_1`] = deployed('live');
    expect(await follow(body.operationId)).toMatchObject({ status: 'succeeded' });
  });

  it('pauses automatic deploys before going back', async () => {
    replies[`POST ${RENDER}/rollback`] = deployed('update_in_progress');
    await goBack('pro_1');
    const changes = calls.filter(({ method, url }) => method !== 'GET' && url.startsWith(RENDER));
    expect(changes.map(({ body }) => body)).toEqual([
      { autoDeployTrigger: 'off' },
      { deployId: 'pro_1' },
    ]);
    expect(await services.database.select().from(autoDeployPauses)).toMatchObject([
      { previousTrigger: 'checksPass' },
    ]);
  });

  it('does not go back if it cannot pause them', async () => {
    replies[`PATCH ${RENDER}`] = () => failure(403);

    expect((await goBack('pro_1')).body.reason).toBe('permissions');
    expect(sent(`POST ${RENDER}/rollback`)).toEqual([]);
  });

  it.each(['when launching', 'later'])('leaves them as they were if it fails %s', async (when) => {
    replies[`POST ${RENDER}/rollback`] = () =>
      when === 'later' ? deployed('update_in_progress') : failure(500);
    replies[`GET ${RENDER}/deploys/dep_1`] = deployed('update_failed');
    const { body } = await goBack('pro_1');
    if (when === 'later') {
      expect(await follow(body.operationId)).toMatchObject({ status: 'failed', failure: 'start' });
    }
    expect(sent(`PATCH ${RENDER}`).at(-1)?.body).toEqual({ autoDeployTrigger: 'checksPass' });
    expect(await services.database.select().from(autoDeployPauses)).toEqual([]);
  });
});

describe('the history', () => {
  const history = async (search = '') =>
    (await browser.get(`/projects/shop/history${search && `?search=${search}`}`)).body;

  beforeEach(async () => {
    await addComponent('server');
    await addDeployments('pre', [OLDER, OLD, NEW]);
    await addDeployments('pro', [OLDER, OLD]);
  });

  it('gathers where each version has been, without knowing who took it there', async () => {
    const { components, entries } = await history();
    expect(components).toEqual([{ id: 'api', name: 'API', target: 'server' }]);
    const outside = { kind: 'deployed', scheduled: null, author: null, operationId: null };
    expect(entries).toMatchObject([
      { name: 'v1.2.0', state: 'pending', places: { pre: outside, pro: null }, created: null },
      { name: 'v1.1.0', state: 'active', places: { pre: outside, pro: outside } },
      { name: 'v1.0.0', state: 'previous', ways: { hand: false, scheduled: false } },
    ]);
  });

  it('tells who deployed by hand, what failed and what was taken back', async () => {
    const launch = (id: string, changes: Partial<typeof operations.$inferInsert>) =>
      services.database.insert(operations).values({
        userId,
        id,
        componentId: 'api',
        environment: 'pro',
        kind: 'deploy',
        method: 'workflow',
        trigger: 'manual',
        commit: NEW,
        version: 'v1.2.0',
        title: 'Cambio',
        status: 'succeeded',
        stages: [],
        createdAt: clock.now,
        finishedAt: clock.now,
        ...changes,
      });
    await launch('known', { commit: OLD, version: 'v1.1.0', externalId: 'pro_2' });
    await launch('broken', { status: 'failed', failure: 'verify' });
    const byAna = { scheduled: false, author: 'ana' };
    expect((await history()).entries).toMatchObject([
      { name: 'v1.2.0', state: 'failed', failure: 'verify', ways: { hand: true } },
      { name: 'v1.1.0', places: { pro: { ...byAna, operationId: 'known' } } },
      { name: 'v1.0.0' },
    ]);

    wait(60_000);
    await launch('again', {});
    wait(60_000);
    await launch('back', {
      kind: 'rollback',
      commit: OLD,
      version: 'v1.1.0',
      replacedCommit: NEW,
      replacedVersion: 'v1.2.0',
    });
    expect((await history()).entries).toMatchObject([
      { name: 'v1.1.0', state: 'active', places: { pro: { operationId: 'back' } } },
      { name: 'v1.2.0', places: { pro: { operationId: 'again' } } },
      { name: 'v1.0.0' },
    ]);
    const { body } = await browser.get('/components/api/history/v1.2.0');
    expect(body.state).toBe('retired');
    expect(body.steps).toMatchObject([
      { kind: 'deployed', environment: 'pre' },
      { kind: 'failed', environment: 'pro', reason: 'verify' },
      { kind: 'deployed', environment: 'pro', operationId: 'again', ...byAna },
      { kind: 'returned', other: 'v1.1.0', operationId: 'back', ...byAna },
    ]);
  });

  it('tells what each version added, asks GitHub once and can be searched', async () => {
    const path = '/components/api/history/v1.1.0';
    expect((await browser.get(path)).body).toMatchObject({
      name: 'v1.1.0',
      goal: 'pro',
      notes: { fixes: [{ title: 'Tildes', pullRequest: 4 }] },
      changesUrl: `https://github.com/demo/api/compare/${OLDER}...${OLD}`,
      previous: { name: 'v1.0.0', externalId: 'pro_1', method: 'workflow' },
      returnTo: null,
    });
    expect((await browser.get('/components/api/history/v1.0.0')).body.returnTo).toEqual({
      externalId: 'pro_1',
      method: 'workflow',
    });
    const found = await history('TÍLDES');
    expect(found).toMatchObject({
      entries: [{ name: 'v1.1.0', hit: 'Tildes' }],
      incomplete: false,
    });
    expect((await history('v1.0')).entries).toMatchObject([{ name: 'v1.0.0', hit: null }]);
    expect((await history('mapa')).entries).toEqual([]);
    expect(sent(`GET ${REPO}/compare/${OLDER}...${OLD}`)).toHaveLength(1);
    expect((await browser.get('/components/api/history/v9.0.0')).status).toBe(404);
    expect((await browser.get('/projects/other/history')).status).toBe(404);
  });

  it('finds a version by its commit, and still tells it when GitHub does not answer', async () => {
    replies[`GET ${REPO}/compare/${OLDER}...${OLD}`] = () => failure(500);
    const { body } = await browser.get(`/components/api/history/${OLD}`);
    expect(body).toMatchObject({ name: 'v1.1.0', notes: null, notesFailure: 'unreachable' });
    const { versions } = (await browser.get('/components/api/history?environment=pro')).body;
    expect(versions).toMatchObject([{ active: true }, { returnMethod: 'workflow' }]);
  });
});
