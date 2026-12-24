import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { saveConnection } from '../src/connections/connections';
import { integrations } from '../src/db/schema';
import { answerCalls, type Call, failure, pem, type Reply } from './network';
import { type Browser, createTestServices, signIn } from './support';
import { currentPre, currentPro } from './templates/samples';

const TOKENS = 'POST https://api.github.com/app/installations/1/access_tokens';
const GRAPHQL = 'POST https://api.github.com/graphql';
const REPOSITORY = 'https://api.github.com/repos/ana/tienda-api';
const request = {
  repository: 'ana/tienda-api',
  template: 'server',
  settings: { environments: { pre: { branch: 'develop' }, pro: {} } },
};

let ana: Browser;
let calls: Call[];
let replies: Record<string, Reply>;
let branches: string[];

const file = (text: string) => ({ text });

function repositoryWith({
  isPrivate = true,
  workflows = {},
}: {
  isPrivate?: boolean;
  workflows?: Record<string, string>;
} = {}) {
  return {
    data: {
      repository: {
        nameWithOwner: 'ana/tienda-api',
        isPrivate,
        defaultBranchRef: { name: 'main', target: { oid: 'base' } },
        workflows: {
          entries: Object.entries(workflows).map(([name, text]) => ({ name, object: file(text) })),
        },
        f0: file('FROM node:24-alpine'),
        f1: null,
        f2: file('{"scripts":{"build":"tsc","build:pre":"tsc"}}'),
        f3: file('{}'),
      },
    },
  };
}

const sent = (key: string) =>
  calls.filter(({ method, url }) => `${method} ${url.split('?')[0]}` === key);
const bodyOf = (key: string) => JSON.parse(sent(key)[0]?.body ?? 'null');

beforeEach(async () => {
  const { services } = await createTestServices(await createTestDatabase());
  ana = await signIn(services, 'ana');
  const app = {
    appId: '1',
    slug: 'nexus',
    clientId: 'demo',
    clientSecret: 'demo',
    privateKey: (await pem('pkcs8')).text,
    webhookSecret: 'demo',
  };
  await services.database.insert(integrations).values({
    provider: 'github',
    encryptedConfiguration: await services.cipher.encrypt(JSON.stringify(app), {
      use: 'githubIntegration',
    }),
    updatedAt: services.now(),
  });
  await saveConnection(services, 'ana-id', 'github', 'ana', {
    installations: [{ id: 1, account: 'ana', kind: 'personal' }],
  });

  calls = [];
  branches = [];
  replies = {
    [TOKENS]: { token: 'ghs_demo' },
    [GRAPHQL]: repositoryWith(),
    [`GET ${REPOSITORY}/actions/secrets`]: { secrets: [{ name: 'REGISTRY_TOKEN' }] },
    [`GET ${REPOSITORY}/actions/secrets/public-key`]: { key_id: '7', key: 'a2V5' },
    [`PUT ${REPOSITORY}/actions/secrets/HEALTH_TOKEN`]: () => new Response(null, { status: 204 }),
    [`GET ${REPOSITORY}/git/commits/base`]: { tree: { sha: 'tree0' } },
    [`POST ${REPOSITORY}/git/trees`]: { sha: 'tree1' },
    [`POST ${REPOSITORY}/git/commits`]: { sha: 'commit1' },
    [`POST ${REPOSITORY}/git/refs`]: ({ body }: Call) => {
      branches.push(JSON.parse(body).ref);
      return { ref: JSON.parse(body).ref };
    },
    [`GET ${REPOSITORY}/pulls`]: [],
    [`POST ${REPOSITORY}/pulls`]: {
      number: 7,
      html_url: 'https://github.com/ana/tienda-api/pull/7',
    },
  };
  answerCalls(calls, replies);
  const answered = globalThis.fetch;
  vi.stubGlobal('fetch', (input: string, init?: RequestInit) => {
    const branch = input.split('/git/ref/')[1];
    if (!branch) return answered(input, init);
    return Promise.resolve(
      branches.includes(`refs/${branch}`) ? Response.json({ ref: branch }) : failure(404),
    );
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('inspection', () => {
  it('describes the repository and the workflows it already has', async () => {
    replies[GRAPHQL] = repositoryWith({
      workflows: { 'deploy-pre.yml': currentPre, 'deploy-prod.yml': currentPro },
    });
    const { status, body } = await ana.post('/setup/inspection', {
      repository: request.repository,
      template: 'server',
    });

    expect(status).toBe(200);
    expect(body).toMatchObject({
      defaultBranch: 'main',
      private: true,
      obstacles: [],
      files: ['Dockerfile', 'package.json', 'package-lock.json'],
      scripts: ['build', 'build:pre'],
      savedSecrets: ['REGISTRY_TOKEN'],
      environments: {
        pre: { file: 'deploy-pre.yml', input: 'ref', accepts: 'ref' },
        pro: { file: 'deploy-prod.yml', input: 'tag', accepts: 'tag' },
      },
    });
    expect(bodyOf(TOKENS)).toEqual({
      permissions: { contents: 'read', secrets: 'read' },
      repositories: ['tienda-api'],
    });
  });

  it('says when GitHub does not show the repository', async () => {
    replies[GRAPHQL] = { data: { repository: null }, errors: [{ type: 'NOT_FOUND' }] };
    const { status, body } = await ana.post('/setup/inspection', {
      repository: request.repository,
      template: 'server',
    });
    expect([status, body.code]).toEqual([404, 'notFound']);
  });
});

describe('preview', () => {
  it('lists files and secrets without writing anything', async () => {
    replies[GRAPHQL] = repositoryWith({ workflows: { 'deploy-pre.yml': currentPre } });
    const { body } = await ana.post('/setup/preview', request);

    expect(body.files).toEqual([
      { path: '.github/workflows/ci.yml', state: 'new', written: true },
      { path: '.github/workflows/deploy-pre.yml', state: 'foreign', written: false },
      { path: '.github/workflows/deploy-prod.yml', state: 'new', written: true },
      { path: 'docker-compose.deploy.yml', state: 'new', written: true },
    ]);
    expect(body.secrets).toEqual([{ name: 'REGISTRY_TOKEN', environment: null, saved: true }]);
    expect(calls.map(({ method, url }) => `${method} ${url.split('?')[0]}`)).toEqual([
      TOKENS,
      GRAPHQL,
      `GET ${REPOSITORY}/actions/secrets`,
    ]);
  });

  it.each([
    { template: 'unknown' },
    { settings: {} },
    { settings: { environments: { pre: { branch: 'a b' } } } },
    { repository: '../../user' },
  ])('rejects %j', async (changes) => {
    const { status, body } = await ana.post('/setup/preview', { ...request, ...changes });
    expect([status, body.code]).toEqual([400, 'invalidRequest']);
  });
});

describe('pull request', () => {
  it('commits only what changes, on its own branch', async () => {
    replies[GRAPHQL] = repositoryWith({ workflows: { 'deploy-pre.yml': currentPre } });
    const { status, body } = await ana.post('/setup/pull-request', request);

    expect(status).toBe(200);
    expect(body.pullRequest).toEqual({
      number: 7,
      url: 'https://github.com/ana/tienda-api/pull/7',
      files: 3,
    });
    expect(bodyOf(TOKENS).permissions).toEqual({
      contents: 'write',
      pull_requests: 'write',
      workflows: 'write',
    });
    const tree = bodyOf(`POST ${REPOSITORY}/git/trees`);
    expect(tree.base_tree).toBe('tree0');
    expect(tree.tree.map(({ path }: { path: string }) => path)).toEqual([
      '.github/workflows/ci.yml',
      '.github/workflows/deploy-prod.yml',
      'docker-compose.deploy.yml',
    ]);
    expect(branches[0]).toMatch(/^refs\/heads\/nexus\/server-[0-9a-f]{16}$/);
    expect(bodyOf(`POST ${REPOSITORY}/pulls`)).toMatchObject({
      base: 'main',
      head: branches[0]?.replace('refs/heads/', ''),
    });
  });

  it('reuses its branch and pull request when it is repeated', async () => {
    replies[`POST ${REPOSITORY}/pulls`] = failure(500);
    expect((await ana.post('/setup/pull-request', request)).status).toBe(502);

    replies[`POST ${REPOSITORY}/pulls`] = { number: 8, html_url: 'https://github.com/8' };
    expect((await ana.post('/setup/pull-request', request)).body.pullRequest.number).toBe(8);

    replies[`GET ${REPOSITORY}/pulls`] = [{ number: 8, html_url: 'https://github.com/8' }];
    expect((await ana.post('/setup/pull-request', request)).body.pullRequest.number).toBe(8);

    expect(branches).toHaveLength(1);
    expect(sent(`POST ${REPOSITORY}/git/commits`)).toHaveLength(1);
    expect(sent(`POST ${REPOSITORY}/pulls`)).toHaveLength(2);
  });

  it('writes nothing when the repository is not ready', async () => {
    replies[GRAPHQL] = repositoryWith({ isPrivate: false });
    const { status, body } = await ana.post('/setup/pull-request', request);

    expect([status, body.code]).toEqual([409, 'repositoryNotReady']);
    expect(branches).toEqual([]);
  });

  it('opens nothing when everything is up to date', async () => {
    await ana.post('/setup/pull-request', request);
    const { tree } = bodyOf(`POST ${REPOSITORY}/git/trees`);
    const generated = Object.fromEntries(
      tree.map(({ path, content }: { path: string; content: string }) => [
        path.replace('.github/workflows/', ''),
        content,
      ]),
    );
    const { 'docker-compose.deploy.yml': compose, ...workflows } = generated;
    const current = repositoryWith({ workflows });
    replies[GRAPHQL] = {
      data: { repository: { ...current.data.repository, f1: file(compose) } },
    };

    const { body } = await ana.post('/setup/pull-request', request);
    expect(body.pullRequest).toBeNull();
    expect(body.environments.pro.file).toBe('deploy-prod.yml');
    expect(branches).toHaveLength(1);
  });

  it('explains that a permission is missing', async () => {
    replies[TOKENS] = failure(422);
    const { status, body } = await ana.post('/setup/pull-request', request);
    expect([status, body.code, body.reason]).toEqual([502, 'providerRejected', 'permissions']);
  });
});

describe('the branch', () => {
  it('is ready before the pull request, which reuses it', async () => {
    const { body } = await ana.post('/setup/branch', request);
    expect(body).toEqual({ branch: branches[0]?.replace('refs/heads/', ''), files: 4 });
    expect(sent(`POST ${REPOSITORY}/pulls`)).toHaveLength(0);

    expect((await ana.post('/setup/pull-request', request)).body.pullRequest.number).toBe(7);
    expect(branches).toHaveLength(1);
  });
});

describe('the setup of a component', () => {
  const component = {
    target: 'server',
    repository: request.repository,
    environments: [{ name: 'pro', branch: 'main', workflow: 'deploy-prod.yml' }],
  };

  async function addComponent(changes: object) {
    replies[`GET ${REPOSITORY}`] = {
      full_name: request.repository,
      private: true,
      archived: false,
      default_branch: 'main',
    };
    const project = await ana.post('/projects', { name: 'Tienda' });
    const added = await ana.post(`/projects/${project.body.id}/components`, {
      ...component,
      ...changes,
    });
    return added.body[0].id as string;
  }

  it('says which files come from an older template', async () => {
    const id = await addComponent({ templateSettings: request.settings });
    const old = '# Nexus · server@0 · 0000000000000000\nname: Desplegar\n';
    replies[GRAPHQL] = repositoryWith({
      workflows: { 'deploy-pre.yml': old, 'ci.yml': 'on: push' },
    });
    const { status, body } = await ana.get(`/setup/components/${id}`);
    expect(status).toBe(200);
    expect(body).toMatchObject({
      component: { id, name: 'tienda-api' },
      repository: request.repository,
      template: { id: 'server', version: 1 },
      settings: request.settings,
      outdated: ['.github/workflows/deploy-pre.yml'],
    });
  });

  it('is only for components that use a template', async () => {
    const id = await addComponent({});
    const { status, body } = await ana.get(`/setup/components/${id}`);
    expect([status, body.code]).toEqual([409, 'notSupported']);
    expect((await ana.get('/setup/components/otro')).status).toBe(404);
  });
});

describe('secrets', () => {
  it('sends the value already encrypted', async () => {
    const { repository } = request;
    const key = await ana.post('/setup/secrets/key', { repository });
    expect(key.body).toEqual({ keyId: '7', key: 'a2V5' });

    const saved = await ana.put('/setup/secrets', {
      repository,
      name: 'HEALTH_TOKEN',
      keyId: '7',
      encryptedValue: 'c2VhbGVk',
    });
    expect(saved.status).toBe(204);
    expect(bodyOf(`PUT ${REPOSITORY}/actions/secrets/HEALTH_TOKEN`)).toEqual({
      key_id: '7',
      encrypted_value: 'c2VhbGVk',
    });
  });

  it.each(['../HEALTH', 'GITHUB_TOKEN', 'con espacio', ''])(
    'rejects the name «%s»',
    async (name) => {
      const { status } = await ana.put('/setup/secrets', {
        repository: request.repository,
        name,
        keyId: '7',
        encryptedValue: 'c2VhbGVk',
      });
      expect(status).toBe(400);
    },
  );
});
