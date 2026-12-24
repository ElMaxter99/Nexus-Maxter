import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { saveConnection } from '../src/connections/connections';
import { environments, integrations } from '../src/db/schema';
import { recordDeployments } from '../src/projects/deployments';
import type { Services } from '../src/services';
import { answerCalls, type Call, failure, pem, type Reply } from './network';
import { type Browser, createTestServices, signIn } from './support';

const GITHUB = 'GET https://api.github.com';
const WEB = `${GITHUB}/repos/ana/web`;
const API = `${GITHUB}/repos/ana/api`;
const LIBRARY = `${GITHUB}/repos/ana/parser`;

let services: Services;
let ana: Browser;
let calls: Call[];
let replies: Record<string, Reply>;

const head = (sha: string) => ({ commit: { sha } });
const repository = (name: string) => ({
  full_name: `ana/${name}`,
  private: true,
  archived: false,
  default_branch: 'main',
});
const run = (id: number, changes: object) => ({
  id,
  event: 'push',
  status: 'completed',
  conclusion: 'success',
  head_branch: 'develop',
  head_sha: `c${id}`,
  display_title: `Cambio ${id}`,
  html_url: `https://github.com/ana/api/actions/runs/${id}`,
  created_at: `2026-12-2${id}T10:00:00Z`,
  ...changes,
});
const deployment = (number: number, changes: object) => ({
  uid: `dpl_${number}`,
  url: `web-${number}.vercel.app`,
  created: Date.UTC(2026, 11, number),
  state: 'READY',
  target: 'production',
  meta: {
    githubCommitSha: `w${number}`,
    githubCommitRef: 'main',
    githubCommitMessage: `Cambio ${number}\n\nDetalle`,
  },
  ...changes,
});

async function newProject(name = 'Tienda') {
  return (await ana.post('/projects', { name })).body.id as string;
}

async function add(projectId: string, component: object) {
  const { status, body } = await ana.post(`/projects/${projectId}/components`, component);
  expect(status).toBe(201);
  return body[0].id as string;
}

const refresh = async (id: string) => (await ana.post(`/components/${id}/refresh`)).body;

beforeEach(async () => {
  ({ services } = await createTestServices(await createTestDatabase()));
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
  const connect = saveConnection.bind(null, services, 'ana-id');
  const installations = [{ id: 1, account: 'ana', kind: 'personal' as const }];
  await connect('github', 'ana', { installations });
  await connect('vercel', 'ana', { method: 'token', token: 'demo', teamId: null });
  await connect('render', 'ana', { token: 'demo' });
  await connect('npm', 'ana', {});
  calls = [];
  replies = {
    'POST https://api.github.com/app/installations/1/access_tokens': { token: 'ghs_demo' },
    [`${GITHUB}/installation/repositories`]: {
      repositories: [
        repository('web'),
        repository('api'),
        { ...repository('old'), archived: true },
      ],
    },
    [WEB]: repository('web'),
    [API]: repository('api'),
    [LIBRARY]: repository('parser'),
    [`${WEB}/tags`]: [],
    [`${API}/tags`]: [
      { name: 'v1.1.0', commit: { sha: 'c3' } },
      { name: 'latest', commit: { sha: 'c3' } },
    ],
    'GET https://api.vercel.com/v9/projects/prj_1': {
      id: 'prj_1',
      name: 'web',
      link: { type: 'github', org: 'ana', repo: 'web', productionBranch: 'main' },
      targets: { production: { id: 'dpl_3', alias: ['web-ana.vercel.app', 'tienda.es'] } },
    },
    'GET https://api.vercel.com/v7/deployments': {
      deployments: [
        deployment(6, {
          target: null,
          meta: { githubCommitSha: 'w6', githubCommitRef: 'develop' },
        }),
        deployment(5, { state: 'CANCELED' }),
        deployment(3, {}),
        deployment(2, { state: 'ERROR' }),
        deployment(1, {}),
      ],
    },
    [`${WEB}/compare/w3...w6`]: { status: 'diverged', ahead_by: 5 },
    'GET https://api.render.com/v1/services/srv-1': {
      id: 'srv-1',
      name: 'api',
      type: 'web_service',
      repo: 'https://github.com/ana/api',
      branch: 'main',
      serviceDetails: { url: 'https://api.onrender.com' },
    },
  };
  answerCalls(calls, replies);
});

afterEach(() => vi.unstubAllGlobals());

describe('choosing what to add', () => {
  it('lists active repositories with their branches and workflows', async () => {
    Object.assign(replies, {
      [`${API}/branches`]: [{ name: 'develop' }, { name: 'main' }],
      [`${API}/actions/workflows`]: {
        workflows: [
          { name: 'Deploy', path: '.github/workflows/deploy.yml', state: 'active' },
          { name: 'Old', path: '.github/workflows/old.yml', state: 'disabled_manually' },
          { name: 'CodeQL', path: 'dynamic/github-code-scanning/codeql', state: 'active' },
        ],
      },
    });
    const { body } = await ana.get('/connections/github/repositories');
    expect(body.map(({ name }: { name: string }) => name)).toEqual(['ana/api', 'ana/web']);
    expect((await ana.get('/connections/github/repositories/ana/api')).body).toEqual({
      name: 'ana/api',
      private: true,
      defaultBranch: 'main',
      branches: ['develop', 'main'],
      workflows: [{ name: 'Deploy', file: 'deploy.yml' }],
    });
    expect((await ana.get('/connections/github/repositories/ana/..')).status).toBe(404);
    expect((await ana.get('/connections/github/repositories/ajena/api')).body).toEqual({
      code: 'providerRejected',
      reason: 'permissions',
    });
  });

  it('asks GitHub only for the chosen repository', async () => {
    const id = await newProject();
    await add(id, { target: 'render', externalId: 'srv-1' });
    const issued = calls.find(({ url }) => url.endsWith('access_tokens'));
    expect(JSON.parse(issued?.body ?? '')).toEqual({
      permissions: { metadata: 'read' },
      repositories: ['api'],
    });
  });
});

describe('projects', () => {
  it('have a unique name', async () => {
    await newProject('Tienda');
    expect(await ana.post('/projects', { name: ' tienda ' })).toMatchObject({
      status: 409,
      body: { code: 'nameTaken' },
    });
    expect((await ana.get('/projects')).body).toEqual([
      { id: expect.any(String), name: 'Tienda', components: 0, lastActivityAt: null, states: [] },
    ]);
  });

  it('are invisible to other users and to the superadmin', async () => {
    const id = await newProject();
    const component = await add(id, { target: 'render', externalId: 'srv-1' });
    const leo = await signIn(services, 'leo');
    const root = await signIn(services, 'root', 'superadmin');
    expect((await leo.get(`/projects/${id}`)).status).toBe(404);
    expect((await leo.get(`/components/${component}`)).status).toBe(404);
    expect((await leo.post(`/components/${component}/refresh`)).status).toBe(404);
    expect((await leo.get('/projects')).body).toEqual([]);
    expect((await root.get('/projects')).status).toBe(403);
  });

  it('reject repeated components and environments', async () => {
    const id = await newProject();
    await add(id, { target: 'render', externalId: 'srv-1' });
    const again = { target: 'render', externalId: 'srv-1', name: 'API' };
    expect((await ana.post(`/projects/${id}/components`, again)).body.code).toBe('nameTaken');
    const environment = { name: 'pro', branch: 'main' };
    const twice = {
      target: 'vercel',
      externalId: 'prj_1',
      environments: [environment, environment],
    };
    expect((await ana.post(`/projects/${id}/components`, twice)).status).toBe(400);
  });
});

describe('GitHub Actions components', () => {
  const server = (environment: object) => ({
    target: 'server',
    repository: 'ana/api',
    environments: [{ name: 'pro', branch: 'main', workflow: 'deploy.yml', ...environment }],
  });

  it('remember which input of the workflow takes the version', async () => {
    const id = await newProject();
    await add(id, server({ workflowInput: 'tag', workflowAccepts: 'tag' }));
    expect(await services.database.select().from(environments)).toMatchObject([
      { workflow: 'deploy.yml', workflowInput: 'tag', workflowAccepts: 'tag' },
    ]);
  });

  it('keep the settings of their template, address and approval', async () => {
    const id = await newProject();
    const templateSettings = { environments: { pro: { directory: 'apps/api/prod' } } };
    const component = await add(id, {
      ...server({ url: 'https://api.example.com', requiresApproval: false }),
      templateSettings,
    });
    expect((await ana.get(`/components/${component}`)).body).toMatchObject({
      usesTemplate: true,
      environments: [{ url: 'https://api.example.com', requiresApproval: false }],
    });
  });

  it('reject settings that their template does not accept', async () => {
    const id = await newProject();
    const templateSettings = { environments: { pro: { directory: '../otro' } } };
    const { status } = await ana.post(`/projects/${id}/components`, {
      ...server({}),
      templateSettings,
    });
    expect(status).toBe(400);
  });

  it.each([
    { workflowInput: 'tag' },
    { workflowAccepts: 'tag' },
    { workflowInput: 'a b' },
    { url: 'http://api.example.com' },
  ])('reject an incomplete or malformed input: %o', async (environment) => {
    const id = await newProject();
    const { status } = await ana.post(`/projects/${id}/components`, server(environment));
    expect(status).toBe(400);
  });
});

describe('Vercel components', () => {
  const web = {
    target: 'vercel',
    externalId: 'prj_1',
    name: 'Web',
    environments: [
      { name: 'pro', branch: 'main' },
      { name: 'pre', branch: null },
    ],
  };

  it('number what reached production and count what waits', async () => {
    const project = await newProject();
    const id = await add(project, web);
    const component = await refresh(id);
    expect(component).toMatchObject({
      name: 'Web',
      repository: 'ana/web',
      state: { kind: 'diverged', commits: 5 },
    });
    expect(component.environments).toMatchObject([
      { name: 'pre', branch: null, deployed: { commit: 'w6', number: 1 } },
      {
        name: 'pro',
        url: 'https://tienda.es',
        deployed: { commit: 'w3', number: 2, version: null, title: 'Cambio 3' },
        lastStatus: 'succeeded',
        checkFailure: null,
      },
    ]);
    expect((await ana.get('/projects')).body[0]).toMatchObject({
      components: 1,
      lastActivityAt: '2026-12-06T00:00:00.000Z',
      states: [{ kind: 'diverged', commits: 5 }],
    });
  });

  it('follow production back to an earlier deployment', async () => {
    const id = await add(await newProject(), web);
    await refresh(id);
    replies['GET https://api.vercel.com/v9/projects/prj_1'] = {
      id: 'prj_1',
      name: 'web',
      targets: { production: { id: 'dpl_1', alias: [] } },
    };
    replies[`${WEB}/compare/w1...w6`] = { status: 'ahead', ahead_by: 9 };
    expect(await refresh(id)).toMatchObject({
      state: { kind: 'pending', commits: 9 },
      environments: [{}, { url: 'https://tienda.es', deployed: { commit: 'w1', number: 1 } }],
    });
  });

  it('keep the last data when Vercel does not answer', async () => {
    const id = await add(await newProject(), web);
    const { environments } = await refresh(id);
    replies['GET https://api.vercel.com/v7/deployments'] = () => failure(503);
    const component = await refresh(id);
    expect(component.state).toEqual({ kind: 'unknown' });
    expect(component.environments[1]).toEqual({ ...environments[1], checkFailure: 'unreachable' });
  });
});

describe('workflow components', () => {
  const api = {
    target: 'server',
    repository: 'ana/api',
    environments: [
      { name: 'pre', branch: 'develop', workflow: 'deploy-pre.yml' },
      { name: 'pro', branch: 'main', workflow: 'deploy-prod.yml' },
    ],
  };
  const runs = (file: string) => `${API}/actions/workflows/${file}/runs`;

  beforeEach(() => {
    Object.assign(replies, {
      [runs('deploy-pre.yml')]: { workflow_runs: [run(3, {})] },
      [runs('deploy-prod.yml')]: {
        workflow_runs: [run(1, { head_branch: 'v1.0.0' })],
      },
      [`${API}/branches/develop`]: head('c4'),
      [`${API}/compare/c3...c4`]: { status: 'ahead', ahead_by: 1 },
      [`${API}/compare/c1...c3`]: { status: 'ahead', ahead_by: 7 },
    });
  });

  it('compare production with what PRE runs', async () => {
    const component = await refresh(await add(await newProject(), api));
    expect(component.state).toEqual({ kind: 'pending', commits: 7 });
    expect(component.environments).toMatchObject([
      { deployed: { version: 'v1.1.0' }, state: { kind: 'pending', commits: 1 } },
      { deployed: { version: 'v1.0.0', commit: 'c1' }, available: { version: 'v1.1.0' } },
    ]);
  });

  it('show failures and running deployments first', async () => {
    const id = await add(await newProject(), api);
    const failed = run(4, { conclusion: 'failure', head_branch: 'v1.1.0' });
    replies[runs('deploy-prod.yml')] = { workflow_runs: [failed, run(1, {})] };
    expect(await refresh(id)).toMatchObject({
      state: { kind: 'failed' },
      environments: [{}, { deployed: { commit: 'c1' } }],
    });
    const running = run(5, { status: 'in_progress', conclusion: null, head_branch: 'v1.1.0' });
    replies[runs('deploy-prod.yml')] = { workflow_runs: [running, failed] };
    expect((await refresh(id)).state).toEqual({ kind: 'running' });
  });

  it('admit not knowing what a manual run deployed, unless Nexus launched it', async () => {
    const id = await add(await newProject(), api);
    const manual = run(5, { event: 'workflow_dispatch', head_branch: 'main' });
    replies[runs('deploy-prod.yml')] = { workflow_runs: [manual, run(1, {})] };
    expect(await refresh(id)).toMatchObject({
      state: { kind: 'unknown' },
      environments: [{}, { deployed: null, state: { kind: 'unknown' } }],
    });

    const key = { userId: 'ana-id', componentId: id, environment: 'pro' as const };
    await recordDeployments(services, key, [
      {
        externalId: '6',
        version: 'v1.1.0',
        commit: 'c3',
        branch: null,
        title: 'Lanzado desde Nexus',
        status: 'running',
        url: null,
        createdAt: new Date('2026-12-26T10:00:00Z'),
      },
    ]);
    const launched = run(6, { event: 'workflow_dispatch', head_branch: 'main' });
    replies[runs('deploy-prod.yml')] = { workflow_runs: [launched, manual] };
    expect(await refresh(id)).toMatchObject({
      state: { kind: 'upToDate' },
      environments: [{}, { deployed: { version: 'v1.1.0', commit: 'c3', number: 3 } }],
    });
  });

  it('tell environments that share a workflow apart', async () => {
    const id = await add(await newProject(), {
      ...api,
      environments: api.environments.map((found) => ({ ...found, workflow: 'deploy.yml' })),
    });
    replies[runs('deploy.yml')] = {
      workflow_runs: [run(3, {}), run(1, { head_branch: 'main' })],
    };
    expect((await refresh(id)).environments).toMatchObject([
      { deployed: { commit: 'c3' } },
      { deployed: { commit: 'c1' } },
    ]);
  });
});

describe('Render components', () => {
  it('compare the live deploy with the branch', async () => {
    const deploy = (number: number, status: string) => ({
      cursor: `${number}`,
      deploy: {
        id: `dep-${number}`,
        status,
        createdAt: `2026-12-1${number}T10:00:00Z`,
        commit: { id: `c${number}`, message: 'Avisos por correo' },
      },
    });
    Object.assign(replies, {
      'GET https://api.render.com/v1/services/srv-1/deploys': [
        deploy(4, 'update_failed'),
        deploy(2, 'live'),
        deploy(1, 'deactivated'),
      ],
      [`${API}/branches/main`]: head('c5'),
      [`${API}/compare/c2...c5`]: ({ url }: Call) => {
        const sha = new URL(url).searchParams.get('page') === '2' ? 'c5' : 'c4';
        const commit = {
          message: `Cambio ${sha}\n\nMás`,
          committer: { date: '2026-12-15T10:00:00Z' },
        };
        return {
          status: 'ahead',
          ahead_by: 101,
          total_commits: 101,
          commits: [{ sha, html_url: `https://github.com/ana/api/commit/${sha}`, commit }],
        };
      },
    });
    const id = await add(await newProject(), { target: 'render', externalId: 'srv-1' });
    expect(await refresh(id)).toMatchObject({
      name: 'api',
      state: { kind: 'failed' },
      environments: [
        {
          url: 'https://api.onrender.com',
          deployed: { commit: 'c2', number: 2 },
          state: { kind: 'pending', commits: 101 },
        },
      ],
    });
    const { body } = await ana.get(`/components/${id}/pending`);
    expect(body.map(({ title }: { title: string }) => title)).toEqual(['Cambio c5', 'Cambio c4']);
  });
});

describe('libraries', () => {
  beforeEach(() => {
    Object.assign(replies, {
      'GET https://registry.npmjs.org/-/org/ana/package': {
        '@ana/parser': 'write',
        '@ana/loose': 'write',
      },
      'GET https://registry.npmjs.org/@ana%2fparser/latest': {
        name: '@ana/parser',
        version: '1.0.6',
        gitHead: 'l1',
        repository: { type: 'git', url: 'git+https://github.com/ana/parser.git' },
      },
      'GET https://registry.npmjs.org/@ana%2floose/latest': {
        name: '@ana/loose',
        version: '0.1.0',
      },
      [`${LIBRARY}/branches/main`]: head('l3'),
      [`${LIBRARY}/contents/package.json`]: { version: '1.0.7' },
      [`${LIBRARY}/compare/l1...l3`]: { status: 'ahead', ahead_by: 2 },
    });
  });

  it('are added together and say what is ready to publish', async () => {
    const project = await newProject();
    const packages = ['@ana/parser', '@ana/loose'];
    const added = await ana.post(`/projects/${project}/components`, { target: 'npm', packages });
    expect(added.body.map(({ name }: { name: string }) => name)).toEqual(['parser', 'loose']);
    const again = await ana.post(`/projects/${project}/components`, { target: 'npm', packages });
    expect(again).toMatchObject({ status: 201, body: [] });

    const [parser, loose] = added.body;
    expect((await refresh(parser.id)).state).toEqual({ kind: 'readyToPublish', version: '1.0.7' });
    expect((await refresh(loose.id)).environments[0].checkFailure).toBe('repository');
    const { body } = await ana.get('/libraries');
    expect(body.map(({ name }: { name: string }) => name)).toEqual(['loose', 'parser']);
  });

  it('must belong to the connected account', async () => {
    const request = { target: 'npm', packages: ['left-pad'] };
    const response = await ana.post(`/projects/${await newProject()}/components`, request);
    expect(response.status).toBe(400);
  });
});
