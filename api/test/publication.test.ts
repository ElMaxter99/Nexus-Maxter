import { blake2b } from '@noble/hashes/blake2.js';
import { and, eq } from 'drizzle-orm';
import nacl from 'tweetnacl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { openSession } from '../src/auth/sessions';
import {
  alerts,
  components,
  connections,
  environments,
  integrations,
  operations,
  projects,
} from '../src/db/schema';
import { deploymentGateway } from '../src/schedules/gateway';
import { encodeBase64 } from '../src/security/encoding';
import type { Services } from '../src/services';
import { npmTemplate } from '../src/templates/catalog/npm';
import { sign } from '../src/templates/mark';
import { answerCalls, type Call, failure, pem, type Reply } from './network';
import { addUser, Browser, createTestServices } from './support';

const REPO = 'https://api.github.com/repos/demo/parser';
const PACKAGE = 'https://registry.npmjs.org/@demo%2fparser';
const NEW = 'a'.repeat(40);
const OLD = 'b'.repeat(40);
const TAGGED = 'c'.repeat(40);
const TAG = `GET ${REPO}/commits/tags%2Fv1.0.7`;
const VERSION = `GET ${PACKAGE}/1.0.7`;
const LOG = 'https://logs.example.com/job';

let services: Services;
let clock: { now: Date };
let calls: Call[];
let replies: Record<string, Reply>;
let privateKey: string;
let browser: Browser;
let userId: string;

const commit = (sha: string) => ({ sha, commit: { message: 'Versión 1.0.7' }, parents: [] });
const sent = (key: string) =>
  calls.filter(({ method, url }) => `${method} ${url.split('?')[0]}` === key);
const bodyOf = (key: string) => JSON.parse(sent(key)[0]?.body ?? 'null');

async function publishWorkflow(approval = true) {
  const { files } = npmTemplate.build(
    { approval },
    { fullName: 'demo/parser', private: true, defaultBranch: 'main', files: {} },
  );
  const content = files.find(({ path }) => path.endsWith('publish.yml'))?.content ?? '';
  return sign(npmTemplate, content);
}

function repositoryState(workflow: string | null, manifest: object) {
  return {
    data: {
      repository: {
        nameWithOwner: 'demo/parser',
        isPrivate: true,
        defaultBranchRef: { name: 'main', target: { oid: NEW } },
        workflows: {
          entries: workflow === null ? [] : [{ name: 'publish.yml', object: { text: workflow } }],
        },
        f0: { text: JSON.stringify(manifest) },
      },
    },
  };
}

const latest = (changes: object = {}) => ({
  name: '@demo/parser',
  version: '1.0.6',
  gitHead: OLD,
  repository: { url: 'git+https://github.com/demo/parser.git' },
  ...changes,
});

const run = (changes: object = {}) => ({
  id: 90,
  status: 'completed',
  conclusion: 'success',
  run_attempt: 1,
  html_url: 'https://github.com/demo/parser/actions/runs/90',
  ...changes,
});

function publishJob(conclusion: string | null) {
  const step = {
    name: 'Enviar a npm',
    status: conclusion ? 'completed' : 'in_progress',
    conclusion,
    started_at: '2026-12-23T20:00:00Z',
    completed_at: conclusion ? '2026-12-23T20:01:00Z' : null,
  };
  return { jobs: [{ ...step, id: 5, name: 'Enviar a npm', steps: [step] }] };
}

const plan = () => browser.post('/components/parser/deployments/plan', { environment: 'pro' });
const publish = (confirmation = '1.0.7') =>
  browser.post('/components/parser/deployments', { environment: 'pro', confirmation });
const follow = async (id: string) => {
  clock.now = new Date(clock.now.getTime() + 3_000);
  return (await browser.get(`/operations/${id}`)).body;
};
const statuses = (checks: { name: string; status: string }[]) =>
  Object.fromEntries(checks.map(({ name, status }) => [name, status]));

beforeEach(async () => {
  ({ services, clock } = await createTestServices(await createTestDatabase()));
  privateKey ??= (await pem('pkcs8')).text;
  userId = await addUser(services, 'ana', { status: 'active', secondFactor: 'app' });
  const { token } = await openSession(services, userId, 'active', 'password', {
    device: 'Mac, Chrome',
    place: null,
  });
  browser = new Browser(services);
  browser.useToken(token);

  const { database, cipher } = services;
  const createdAt = clock.now;
  await database.insert(integrations).values({
    provider: 'github',
    encryptedConfiguration: await cipher.encrypt(
      JSON.stringify({ appId: '1', slug: 'nexus', clientId: 'x', clientSecret: 'x', privateKey }),
      { use: 'githubIntegration' },
    ),
    updatedAt: createdAt,
  });
  const credentials = {
    github: { installations: [{ id: 1, account: 'demo', kind: 'personal' }] },
    npm: {},
  };
  for (const provider of ['github', 'npm'] as const) {
    const secret = JSON.stringify(credentials[provider]);
    await database.insert(connections).values({
      userId,
      id: provider,
      provider,
      account: 'demo',
      encryptedCredential: await cipher.encrypt(secret, { userId, connectionId: provider }),
      createdAt,
    });
  }
  await database.insert(projects).values({ userId, id: 'shop', name: 'Tienda', createdAt });
  await database.insert(components).values({
    userId,
    id: 'parser',
    projectId: 'shop',
    name: 'parser',
    repository: 'demo/parser',
    target: 'npm',
    connectionId: 'npm',
    externalId: '@demo/parser',
    createdAt,
  });
  await database.insert(environments).values({
    userId,
    componentId: 'parser',
    name: 'pro',
    deployedCommit: OLD,
    deployedVersion: '1.0.6',
  });

  calls = [];
  replies = {
    'POST https://api.github.com/app/installations/1/access_tokens': { token: 'ghs_demo' },
    'POST https://api.github.com/graphql': repositoryState(await publishWorkflow(), {
      name: '@demo/parser',
      version: '1.0.7',
    }),
    [`GET ${REPO}`]: { full_name: 'demo/parser', private: true, default_branch: 'main' },
    [TAG]: () => failure(404),
    [`GET ${REPO}/commits/${NEW}`]: commit(NEW),
    [`GET ${REPO}/actions/runs`]: {
      workflow_runs: [
        { path: '.github/workflows/ci.yml', status: 'completed', conclusion: 'success' },
        { path: '.github/workflows/publish.yml', status: 'completed', conclusion: 'failure' },
      ],
    },
    [`GET ${REPO}/commits/${NEW}/check-runs`]: { check_runs: [] },
    [`GET ${REPO}/commits/${NEW}/status`]: { state: 'pending', total_count: 0 },
    [`GET ${REPO}/compare/${OLD}...${NEW}`]: { total_commits: 0, commits: [] },
    [`GET ${PACKAGE}/latest`]: latest(),
    [VERSION]: () => failure(404),
    [`POST ${REPO}/git/refs`]: { ref: 'refs/tags/v1.0.7' },
    [`POST ${REPO}/actions/workflows/publish.yml/dispatches`]: {
      workflow_run_id: 90,
      html_url: run().html_url,
    },
    [`GET ${REPO}/actions/runs/90`]: run(),
    [`GET ${REPO}/actions/runs/90/jobs`]: publishJob('success'),
    [`POST ${REPO}/actions/runs/90/rerun-failed-jobs`]: {},
    [`GET ${REPO}/actions/jobs/5/logs`]: () =>
      new Response(null, { status: 302, headers: { location: LOG } }),
    [`GET ${LOG}`]: () => new Response('npm error code ENEEDAUTH'),
  };
  answerCalls(calls, replies);
});

afterEach(() => vi.unstubAllGlobals());

describe('the plan of a publication', () => {
  it('proposes the version of the repository and what npm needs to know', async () => {
    const { status, body } = await plan();

    expect(status).toBe(200);
    expect(body).toMatchObject({
      ready: true,
      candidate: { commit: NEW, version: '1.0.7' },
      current: { version: '1.0.6' },
      publication: {
        packageName: '@demo/parser',
        repository: 'demo/parser',
        workflow: 'publish.yml',
        command: 'npm stage publish',
      },
    });
    expect(statuses(body.checks)).toEqual({
      ci: 'passed',
      version: 'passed',
      unpublished: 'passed',
      workflow: 'passed',
      publisher: 'none',
    });
  });

  it('knows that the trusted publisher works once it has published', async () => {
    replies[`GET ${PACKAGE}/latest`] = latest({ _npmUser: { trustedPublisher: { id: 'github' } } });
    expect(statuses((await plan()).body.checks)).toMatchObject({ publisher: 'passed' });
  });

  it('publishes the tagged commit when the tag is already there', async () => {
    Object.assign(replies, {
      [TAG]: commit(TAGGED),
      [`GET ${REPO}/contents/package.json`]: { name: '@demo/parser', version: '1.0.7' },
      [`GET ${REPO}/commits/${TAGGED}/check-runs`]: { check_runs: [] },
      [`GET ${REPO}/commits/${TAGGED}/status`]: { state: 'success', total_count: 1 },
      [`GET ${REPO}/compare/${OLD}...${TAGGED}`]: { total_commits: 0, commits: [] },
    });
    expect((await plan()).body).toMatchObject({ ready: true, candidate: { commit: TAGGED } });

    replies[`GET ${REPO}/contents/package.json`] = { name: '@demo/parser', version: '1.0.5' };
    const { body } = await plan();
    expect(statuses(body.checks)).toMatchObject({ version: 'failed' });
    expect(body.ready).toBe(false);
  });

  it.each([
    ['the version is already in npm', () => ({ [VERSION]: latest({ version: '1.0.7' }) })],
    ['npm has a newer one', () => ({ [`GET ${PACKAGE}/latest`]: latest({ version: '1.1.0' }) })],
    ['npm does not answer', () => ({ [VERSION]: () => failure(503) })],
    [
      'npm does not tell its latest version',
      () => ({ [`GET ${PACKAGE}/latest`]: () => failure(503) }),
    ],
    [
      'the checks fail',
      () => ({ [`GET ${REPO}/commits/${NEW}/status`]: { state: 'failure', total_count: 1 } }),
    ],
  ])('does not publish when %s', async (_, answers) => {
    Object.assign(replies, answers());
    expect((await plan()).body.ready).toBe(false);
    expect(await publish()).toMatchObject({ status: 409, body: { code: 'checksFailed' } });
    expect(sent(`POST ${REPO}/git/refs`)).toHaveLength(0);
  });

  it.each([
    ['workflow', null, '@demo/parser'],
    ['workflow', 'on:\n  push:\n    tags: ["v*"]\n', '@demo/parser'],
    ['package', undefined, '@demo/other'],
  ])('needs a repository that can publish it: %s', async (reason, workflow, name) => {
    replies['POST https://api.github.com/graphql'] = repositoryState(
      workflow === undefined ? await publishWorkflow() : workflow,
      { name, version: '1.0.7' },
    );
    expect(await plan()).toMatchObject({ status: 409, body: { code: 'notSupported', reason } });
  });
});

describe('the CI of a publication', () => {
  it('is only looked at when there is a version to publish', async () => {
    const required = async () => (await browser.get('/components/parser/ci')).body;
    expect(await required()).toEqual([]);
    expect(calls).toEqual([]);

    await services.database
      .update(environments)
      .set({ availableCommit: NEW, availableVersion: '1.0.7' });
    const ci = {
      id: 1,
      path: '.github/workflows/ci.yml',
      event: 'push',
      display_title: 'Tildes',
      head_branch: 'main',
      head_sha: NEW,
      status: 'in_progress',
      conclusion: null,
      run_started_at: '2026-12-23T20:00:00Z',
      updated_at: '2026-12-23T20:01:00Z',
      html_url: 'https://github.com/demo/parser/actions/runs/1',
    };
    replies[`GET ${REPO}/actions/runs`] = {
      workflow_runs: [{ ...ci, id: 2, path: '.github/workflows/publish.yml' }, ci],
    };
    replies[`GET ${REPO}/commits/${NEW}/status`] = { state: 'pending', statuses: [] };
    expect(await required()).toMatchObject([
      { componentId: 'parser', commit: NEW, branch: 'main', status: 'running' },
    ]);
  });
});

describe('a publication', () => {
  it('is confirmed with its version and a recent identity', async () => {
    for (const typed of ['PRO', '', 'v1.0.7']) expect((await publish(typed)).status).toBe(400);
    replies[TAG.replace('1.0.7', '1.0.8')] = () => failure(404);
    expect((await publish('1.0.8')).status).toBe(404);
    clock.now = new Date(clock.now.getTime() + 13 * 60 * 60_000);
    expect(await publish()).toMatchObject({ status: 403, body: { code: 'confirmationRequired' } });
    expect(calls.some(({ url }) => url.endsWith('/dispatches'))).toBe(false);
  });

  it('is out of reach for another user', async () => {
    const other = await addUser(services, 'eva', { status: 'active', secondFactor: 'app' });
    const { token } = await openSession(services, other, 'active', 'password', {
      device: 'Mac, Chrome',
      place: null,
    });
    browser.useToken(token);
    expect((await plan()).status).toBe(404);
    expect((await publish()).status).toBe(404);
  });

  it('tags the commit, launches the workflow and waits for the approval in npm', async () => {
    const { status, body } = await publish();
    expect(status).toBe(202);
    expect(bodyOf(`POST ${REPO}/git/refs`)).toEqual({ ref: 'refs/tags/v1.0.7', sha: NEW });
    expect(bodyOf(`POST ${REPO}/actions/workflows/publish.yml/dispatches`)).toMatchObject({
      ref: 'main',
      inputs: { tag: 'v1.0.7' },
    });

    const waiting = await follow(body.operationId);
    expect(waiting).toMatchObject({ status: 'running', version: '1.0.7' });
    expect(
      waiting.stages.map(({ id, status }: { id: string; status: string }) => [id, status]),
    ).toEqual([
      ['5', 'succeeded'],
      ['npmApproval', 'running'],
    ]);
    expect((await browser.get('/libraries')).body[0].publication).toEqual({
      id: body.operationId,
      version: '1.0.7',
      status: 'running',
      stage: 'npmApproval',
    });

    expect((await browser.get('/projects/shop/activity')).body).toMatchObject([
      { componentId: 'parser', id: body.operationId, status: 'waiting', version: '1.0.7' },
    ]);

    calls.length = 0;
    clock.now = new Date(clock.now.getTime() + 3 * 24 * 60 * 60_000);
    await services.database.update(operations).set({ checkedAt: null });
    const session = await openSession(services, userId, 'active', 'password', {
      device: 'Mac, Chrome',
      place: null,
    });
    browser.useToken(session.token);
    expect((await follow(body.operationId)).status).toBe('running');
    expect(calls.some(({ url }) => url.includes('/actions/'))).toBe(false);

    replies[VERSION] = latest({ version: '1.0.7' });
    const published = await follow(body.operationId);
    expect(published.status).toBe('succeeded');
    expect(published.stages.at(-1)).toMatchObject({ id: 'npmApproval', status: 'succeeded' });
  });

  it('names the last stage after what the workflow does', async () => {
    replies['POST https://api.github.com/graphql'] = repositoryState(await publishWorkflow(false), {
      name: '@demo/parser',
      version: '1.0.7',
    });
    expect((await plan()).body.publication.command).toBe('npm publish');
    const { body } = await publish();
    const followed = await follow(body.operationId);
    expect(followed.stages.at(-1).id).toBe('npmRelease');
    expect(followed.component.packageName).toBe('@demo/parser');
  });

  it('can stop waiting for the approval', async () => {
    const { body } = await publish();
    await follow(body.operationId);
    expect((await browser.post(`/operations/${body.operationId}/cancel`)).status).toBe(202);
    expect(await follow(body.operationId)).toMatchObject({ status: 'cancelled' });
    expect(calls.some(({ url }) => url.endsWith('/cancel'))).toBe(false);
  });

  it.each([
    ['refuses the publisher', '- OIDC permission denied for this action.', 'publisher'],
    ['has the version already', '- You cannot publish over the previous versions.', null],
  ])('tells a rejected publisher from other refusals when npm %s', async (_, reason, failure) => {
    const { body } = await publish();
    Object.assign(replies, {
      [`GET ${REPO}/actions/runs/90`]: run({ conclusion: 'failure' }),
      [`GET ${REPO}/actions/runs/90/jobs`]: publishJob('failure'),
      [`GET ${LOG}`]: () =>
        new Response(`npm error code E403\nnpm error 403 403 Forbidden - PUT ${PACKAGE} ${reason}`),
    });
    expect(await follow(body.operationId)).toMatchObject({ status: 'failed', failure });
  });

  it('says that npm does not know the publisher and repeats only what failed', async () => {
    const { body } = await publish();
    replies[`GET ${REPO}/actions/runs/90`] = run({ conclusion: 'failure' });
    replies[`GET ${REPO}/actions/runs/90/jobs`] = publishJob('failure');
    const failed = await follow(body.operationId);
    expect(failed).toMatchObject({ status: 'failed', failure: 'publisher' });
    expect(failed.stages.at(-1)).toMatchObject({ id: 'npmApproval', status: 'waiting' });
    const [alert] = await services.database.select().from(alerts);
    expect(alert?.content).toMatchObject({ kind: 'failure', library: true });

    const retry = (confirmation: string) =>
      browser.post(`/operations/${body.operationId}/retry`, { confirmation });
    expect((await retry('PRO')).status).toBe(400);
    expect((await retry('1.0.8')).status).toBe(400);
    const again = await retry('1.0.7');
    expect(again.status).toBe(202);
    replies[`GET ${REPO}/actions/runs/90`] = run({ run_attempt: 2 });
    replies[`GET ${REPO}/actions/runs/90/jobs`] = publishJob('success');
    const waiting = await follow(again.body.operationId);
    expect(waiting.stages.map(({ id }: { id: string }) => id)).toEqual(['5', 'npmApproval']);
  });

  it('does not launch anything if the tag moves in the meantime', async () => {
    let asked = 0;
    replies[TAG] = () => {
      asked += 1;
      return asked === 1 ? failure(404) : commit(TAGGED);
    };
    expect((await publish()).status).toBe(502);
    expect(calls.some(({ url }) => url.endsWith('/dispatches'))).toBe(false);
    const [operation] = await services.database
      .select()
      .from(operations)
      .where(and(eq(operations.userId, userId), eq(operations.componentId, 'parser')));
    expect(operation).toMatchObject({ status: 'failed', failure: 'version' });
  });

  describe('of the first version of a package', () => {
    const SECRET = `${REPO}/actions/secrets/NPM_STAGE_TOKEN`;
    const WHOAMI = 'GET https://registry.npmjs.org/-/whoami';
    const pair = nacl.box.keyPair();

    beforeEach(async () => {
      const { database, cipher } = services;
      await database.update(environments).set({ deployedCommit: null, deployedVersion: null });
      const stored = JSON.stringify({ stageKey: 'npm_demo', savedAt: clock.now.toISOString() });
      await database
        .update(connections)
        .set({ encryptedCredential: await cipher.encrypt(stored, { userId, connectionId: 'npm' }) })
        .where(eq(connections.id, 'npm'));
      Object.assign(replies, {
        [`GET ${PACKAGE}/latest`]: () => failure(404),
        [`GET ${PACKAGE}/next`]: () => failure(404),
        [WHOAMI]: { username: 'ana' },
        [`GET ${REPO}/actions/secrets/public-key`]: {
          key_id: 'k1',
          key: encodeBase64(pair.publicKey),
        },
        [`PUT ${SECRET}`]: () => new Response(null, { status: 201 }),
        [`DELETE ${SECRET}`]: () => new Response(null, { status: 204 }),
      });
    });

    it.each([true, false])('leaves it waiting in npm (approval: %s)', async (approval) => {
      replies['POST https://api.github.com/graphql'] = repositoryState(
        await publishWorkflow(approval),
        { name: '@demo/parser', version: '1.0.7' },
      );
      const { body } = await plan();
      expect(body).toMatchObject({
        ready: true,
        current: { version: null },
        publication: { command: 'npm stage publish' },
      });
      expect(statuses(body.checks)).toEqual({
        ci: 'passed',
        version: 'passed',
        packageName: 'passed',
        workflow: 'passed',
        npmKey: 'passed',
      });
    });

    it('lends the key to the repository only while it is sent', async () => {
      const { body } = await publish();
      const { key_id, encrypted_value } = bodyOf(`PUT ${SECRET}`);
      expect(key_id).toBe('k1');
      const sealed = Uint8Array.from(atob(encrypted_value), (one) => one.charCodeAt(0));
      const sender = sealed.slice(0, 32);
      const nonce = blake2b(Uint8Array.of(...sender, ...pair.publicKey), { dkLen: 24 });
      const opened = nacl.box.open(sealed.slice(32), nonce, sender, pair.secretKey);
      expect(new TextDecoder().decode(opened ?? undefined)).toBe('npm_demo');
      expect(sent(`DELETE ${SECRET}`)).toHaveLength(0);

      expect((await follow(body.operationId)).stages.at(-1).id).toBe('npmApproval');
      expect(sent(`DELETE ${SECRET}`)).toHaveLength(1);
      replies[VERSION] = latest({ version: '1.0.7' });
      expect((await follow(body.operationId)).status).toBe('succeeded');
      expect(sent(`DELETE ${SECRET}`)).toHaveLength(1);
    });

    it('takes the key back when the workflow does not start', async () => {
      replies[`POST ${REPO}/actions/workflows/publish.yml/dispatches`] = () => failure(422);
      expect((await publish()).status).toBe(502);
      expect(sent(`PUT ${SECRET}`)).toHaveLength(1);
      expect(sent(`DELETE ${SECRET}`)).toHaveLength(1);
    });

    it('is over once a prerelease is out', async () => {
      replies[`GET ${PACKAGE}/next`] = latest({ version: '1.0.7-beta.1' });
      await services.database.update(environments).set({ deployedVersion: '1.0.7-beta.1' });
      const { checks } = (await plan()).body;
      expect(statuses(checks)).toMatchObject({ unpublished: 'passed', publisher: 'none' });
      expect(statuses(checks)).not.toHaveProperty('npmKey');
    });

    it('says that npm refuses the key and lends the new one when repeating', async () => {
      const { body } = await publish();
      replies[`GET ${REPO}/actions/runs/90`] = run({ conclusion: 'failure' });
      replies[`GET ${REPO}/actions/runs/90/jobs`] = publishJob('failure');
      expect(await follow(body.operationId)).toMatchObject({ failure: 'npmKey' });
      const again = await browser.post(`/operations/${body.operationId}/retry`, {
        confirmation: '1.0.7',
      });
      expect(again.status).toBe(202);
      expect(sent(`PUT ${SECRET}`)).toHaveLength(2);
    });

    it.each([
      ['there is no key', { npmKey: 'none' }, () => ({})],
      ['npm refuses the key', { npmKey: 'failed' }, () => ({ [WHOAMI]: () => failure(401) })],
      ['npm does not answer', { npmKey: 'unknown' }, () => ({ [WHOAMI]: () => failure(503) })],
      [
        'another repository has the name',
        { packageName: 'failed' },
        () => ({ [`GET ${PACKAGE}/latest`]: latest({ repository: 'github:otra/parser' }) }),
      ],
      [
        'the workflow cannot use the key',
        { workflow: 'none' },
        async () => {
          const content = (await publishWorkflow()).replaceAll('NPM_STAGE_TOKEN', 'OTHER');
          const manifest = { name: '@demo/parser', version: '1.0.7' };
          return { 'POST https://api.github.com/graphql': repositoryState(content, manifest) };
        },
      ],
    ])('does not go out when %s', async (_, expected, answers) => {
      Object.assign(replies, await answers());
      if ('npmKey' in expected && expected.npmKey === 'none') {
        const encryptedCredential = await services.cipher.encrypt('{}', {
          userId,
          connectionId: 'npm',
        });
        await services.database
          .update(connections)
          .set({ encryptedCredential })
          .where(eq(connections.id, 'npm'));
      }
      expect(statuses((await plan()).body.checks)).toMatchObject(expected);
      expect((await publish()).body.code).toBe('checksFailed');
      expect(sent(`PUT ${SECRET}`)).toHaveLength(0);
    });
  });

  it('cannot be scheduled', async () => {
    const outcome = await deploymentGateway.start(
      services,
      {
        userId,
        componentId: 'parser',
        environment: 'pro',
        ref: '1.0.7',
        requiresApproval: false,
        idempotencyKey: 'schedule-1',
        expectedCommit: null,
      },
      () => ({ kind: 'allowed' }),
    );
    expect(outcome).toEqual({ kind: 'blocked', blockers: ['notSupported'] });
    expect(calls.some(({ url }) => url.endsWith('/dispatches'))).toBe(false);
  });
});
