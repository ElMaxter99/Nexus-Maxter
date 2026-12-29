import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { saveConnection } from '../src/connections/connections';
import { saveNpmAccount } from '../src/connections/npm-accounts';
import {
  autoDeployPauses,
  components,
  deployments,
  environments,
  integrations,
  operations,
} from '../src/db/schema';
import { releaseStages } from '../src/operations/publication';
import { recordDeployments } from '../src/projects/deployments';
import { refreshOldest } from '../src/projects/refresh-oldest';
import type { Services } from '../src/services';
import { answerCalls, type Call, failure, pem, type Reply } from './network';
import { type Browser, createTestServices, signIn } from './support';

const GITHUB = 'GET https://api.github.com';
const WEB = `${GITHUB}/repos/ana/web`;
const API = `${GITHUB}/repos/ana/api`;
const LIBRARY = `${GITHUB}/repos/ana/parser`;

let services: Services;
let clock: { now: Date };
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
  ({ services, clock } = await createTestServices(await createTestDatabase()));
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
  await saveNpmAccount(services, 'ana-id', 'ana');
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
      { id: expect.any(String), name: 'Tienda', components: [], lastActivityAt: null },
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

describe('changing and removing', () => {
  const web = {
    target: 'vercel',
    externalId: 'prj_1',
    name: 'Web',
    environments: [
      { name: 'pro', branch: 'main' },
      { name: 'pre', branch: null },
    ],
  };

  it('renames a project unless the name is taken', async () => {
    const id = await newProject('Tienda');
    await newProject('Blog');
    expect((await ana.put(`/projects/${id}`, { name: 'blog' })).body.code).toBe('nameTaken');
    expect((await ana.put(`/projects/${id}`, { name: 'TIENDA' })).status).toBe(204);
    expect((await ana.get(`/projects/${id}`)).body.name).toBe('TIENDA');
  });

  it('checks a component again after changing its branch', async () => {
    const project = await newProject();
    const id = await add(project, web);
    await refresh(id);
    replies[`${WEB}/branches/develop`] = head('w7');
    const changes = { name: 'Escaparate', environments: [{ name: 'pre', branch: 'develop' }] };
    expect((await ana.put(`/components/${id}`, changes)).status).toBe(204);
    expect((await ana.get(`/components/${id}`)).body).toMatchObject({
      name: 'Escaparate',
      project: { id: project, name: 'Tienda' },
      environments: [{ name: 'pre', branch: 'develop' }, { branch: 'main' }],
    });
  });

  it('only accepts the branches that Nexus decides', async () => {
    const id = await add(await newProject(), web);
    const change = (environment: object) =>
      ana.put(`/components/${id}`, { name: 'Web', environments: [environment] });
    expect((await change({ name: 'pro', branch: 'develop' })).status).toBe(400);
    expect((await change({ name: 'pro', branch: 'main' })).status).toBe(204);
  });

  it('does not repeat a name inside the project', async () => {
    const project = await newProject();
    const id = await add(project, web);
    await add(project, { target: 'render', externalId: 'srv-1' });
    expect((await ana.put(`/components/${id}`, { name: 'API' })).body.code).toBe('nameTaken');
  });

  it('shows the latest deployments and which one is active', async () => {
    const component = await refresh(await add(await newProject(), web));
    expect((await ana.get(`/components/${component.id}`)).body.deployments).toMatchObject([
      { id: 'dpl_5', status: 'cancelled', active: false },
      { id: 'dpl_3', number: 2, active: true },
      { id: 'dpl_2', status: 'failed' },
      { id: 'dpl_1', number: 1 },
    ]);
  });

  it('removes a component and a project with their history', async () => {
    const project = await newProject();
    const first = await add(project, web);
    const second = await add(project, { target: 'render', externalId: 'srv-1' });
    await refresh(first);
    expect((await ana.delete(`/components/${first}`)).status).toBe(204);
    expect((await ana.get(`/components/${first}`)).status).toBe(404);
    expect((await ana.delete(`/projects/${project}`)).status).toBe(204);
    expect((await ana.get(`/components/${second}`)).status).toBe(404);
    expect(await services.database.select().from(environments)).toEqual([]);
    expect(await services.database.select().from(deployments)).toEqual([]);
  });

  it('gives the automatic deployments back before removing', async () => {
    const project = await newProject();
    const id = await add(project, { target: 'render', externalId: 'srv-1' });
    await services.database.insert(autoDeployPauses).values({
      userId: 'ana-id',
      componentId: id,
      operationId: 'op-1',
      previousTrigger: 'commit',
      createdAt: services.now(),
    });
    const service = 'PATCH https://api.render.com/v1/services/srv-1';
    replies[service] = failure(503);
    const blocked = await ana.delete(`/components/${id}`);
    expect(blocked.body).toMatchObject({ code: 'providerRejected', reason: 'unreachable' });
    expect((await ana.get(`/components/${id}`)).status).toBe(200);
    expect(await services.database.select().from(autoDeployPauses)).toHaveLength(1);

    calls.length = 0;
    replies[service] = {};
    expect((await ana.delete(`/projects/${project}`)).status).toBe(204);
    const resumed = calls.find(({ url, method }) => method === 'PATCH' && url.endsWith('srv-1'));
    expect(JSON.parse(resumed?.body ?? '')).toEqual({ autoDeployTrigger: 'commit' });
  });

  it('removes a component whose service no longer exists', async () => {
    const id = await add(await newProject(), { target: 'render', externalId: 'srv-1' });
    await services.database.insert(autoDeployPauses).values({
      userId: 'ana-id',
      componentId: id,
      operationId: 'op-1',
      previousTrigger: 'commit',
      createdAt: services.now(),
    });
    replies['PATCH https://api.render.com/v1/services/srv-1'] = failure(404);
    expect((await ana.delete(`/components/${id}`)).status).toBe(204);
  });

  it('is only for the owner', async () => {
    const project = await newProject();
    const id = await add(project, web);
    const leo = await signIn(services, 'leo');
    expect((await leo.put(`/projects/${project}`, { name: 'Mía' })).status).toBe(404);
    expect((await leo.put(`/components/${id}`, { name: 'Mía' })).status).toBe(404);
    expect((await leo.delete(`/components/${id}`)).status).toBe(404);
    expect((await leo.delete(`/projects/${project}`)).status).toBe(404);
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

  it('change their workflow, unless a template writes it', async () => {
    const id = await newProject();
    const chosen = { workflow: 'release.yml', workflowInput: 'tag', workflowAccepts: 'tag' };
    const change = async (component: string, environment: object) => {
      const environments = [{ name: 'pro', branch: 'main', ...environment }];
      return (await ana.put(`/components/${component}`, { name: component, environments })).status;
    };
    const component = await add(id, server({}));
    expect(await change(component, { workflow: 'release.yml' })).toBe(400);
    expect(await change(component, chosen)).toBe(204);
    expect(await services.database.select().from(environments)).toMatchObject([chosen]);
    expect((await ana.get(`/components/${component}`)).body).toMatchObject({
      environments: [{ workflow: 'release.yml' }],
    });

    const templateSettings = { environments: { pro: { directory: 'apps/api/prod' } } };
    const written = await add(id, { ...server({}), name: 'Pagos', templateSettings });
    expect(await change(written, chosen)).toBe(400);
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
      lastActivityAt: '2026-12-06T00:00:00.000Z',
      components: [
        { name: 'Web', target: 'vercel', state: { kind: 'diverged', commits: 5 }, approval: null },
      ],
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

  it('forget what was squashed into production, but not what is still missing', async () => {
    const cart = { filename: 'cart.ts', status: 'modified', sha: 'b1' };
    const other = { filename: 'home.ts', status: 'modified', sha: 'b2' };
    const id = await add(await newProject(), web);
    replies[`${WEB}/compare/w3...w6`] = { status: 'diverged', ahead_by: 5, files: [cart] };
    replies[`${WEB}/compare/w6...w3`] = {
      status: 'diverged',
      ahead_by: 1,
      files: [other, cart],
    };
    expect((await refresh(id)).state).toEqual({ kind: 'newerThanBranch' });
    expect((await ana.get(`/components/${id}/pending`)).body).toEqual([]);

    replies[`${WEB}/compare/w6...w3`] = {
      status: 'diverged',
      ahead_by: 1,
      files: [{ ...cart, sha: 'b0' }],
    };
    expect((await refresh(id)).state).toEqual({ kind: 'diverged', commits: 5 });

    replies[`${WEB}/compare/w3...w6`] = { status: 'ahead', ahead_by: 5, files: [] };
    expect((await refresh(id)).state).toEqual({ kind: 'upToDate' });
  });

  it('keep the last data when Vercel does not answer', async () => {
    const id = await add(await newProject(), web);
    const { environments } = await refresh(id);
    replies['GET https://api.vercel.com/v7/deployments'] = () => failure(503);
    const component = await refresh(id);
    expect(component.state).toEqual({ kind: 'unknown' });
    expect(component.environments[1]).toEqual({
      ...environments[1],
      checkFailure: 'unreachable',
      failingProvider: 'vercel',
    });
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

  it('know which components install them, also through another library', async () => {
    Object.assign(replies, {
      'GET https://registry.npmjs.org/@ana%2floose/latest': {
        name: '@ana/loose',
        version: '0.1.0',
        dependencies: { '@ana/parser': '^1.0.0' },
      },
      [`${API}/contents/package.json`]: { dependencies: { '@ana/loose': '0.1.0' } },
    });
    const project = await newProject();
    const packages = ['@ana/parser', '@ana/loose'];
    const added = await ana.post(`/projects/${project}/components`, { target: 'npm', packages });
    const [parser, loose] = added.body;
    const api = await add(project, { target: 'render', externalId: 'srv-1' });

    const { body } = await ana.get(`/components/${parser.id}/dependents`);
    expect(body).toEqual([
      { id: loose.id, name: 'loose', target: 'npm', range: '^1.0.0', through: null },
      { id: api, name: 'api', target: 'render', range: null, through: 'loose' },
    ]);
    expect((await ana.get(`/components/${api}/dependents`)).status).toBe(404);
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
    expect((await refresh(loose.id)).environments[0]).toMatchObject({
      checkFailure: 'repository',
      failingProvider: 'github',
    });
    const { body } = await ana.get('/libraries');
    expect(body.map(({ name }: { name: string }) => name)).toEqual(['loose', 'parser']);
  });

  it('are added without asking npm, and learn their repository when checked', async () => {
    const latest = 'GET https://registry.npmjs.org/@ana%2fparser/latest';
    const answer = replies[latest];
    replies[latest] = () => failure(429);
    const npmCalls = () => calls.filter(({ url }) => url.includes('registry.npmjs.org')).length;
    const project = await newProject();
    calls.length = 0;
    const id = await add(project, { target: 'npm', packages: ['@ana/parser'] });
    expect(npmCalls()).toBe(0);
    expect((await refresh(id)).environments[0]).toMatchObject({
      checkFailure: 'quota',
      failingProvider: 'npm',
    });

    replies[latest] = answer;
    expect(await refresh(id)).toMatchObject({
      repository: 'ana/parser',
      state: { kind: 'readyToPublish', version: '1.0.7' },
    });
    expect(npmCalls()).toBe(2);
  });

  describe('that npm does not have yet', () => {
    const NEW_LIBRARY = `${GITHUB}/repos/ana/nuevo`;
    const latest = 'GET https://registry.npmjs.org/@ana%2fnuevo/latest';
    const next = 'GET https://registry.npmjs.org/@ana%2fnuevo/next';
    const request = { target: 'npm', packages: ['@ana/nuevo'], repository: 'ana/nuevo' };
    const repository = (name: string, archived = false) => ({
      full_name: `ana/${name}`,
      private: true,
      default_branch: 'main',
      archived,
    });
    const manifest = (values: object) => ({ object: { text: JSON.stringify(values) } });

    beforeEach(() => {
      const repositories = ['nuevo', 'parser', 'interno', 'ajeno', 'web', 'roto'].map((name) =>
        repository(name),
      );
      Object.assign(replies, {
        [`${GITHUB}/installation/repositories`]: {
          repositories: [...repositories, repository('viejo', true)],
        },
        'POST https://api.github.com/graphql': {
          data: {
            r0: manifest({ name: '@ana/nuevo', version: '1.0.0' }),
            r1: manifest({ name: '@ana/parser', version: '1.0.7' }),
            r2: manifest({ name: '@ana/interno', version: '1.0.0', private: true }),
            r3: manifest({ name: '@otra/ajeno', version: '1.0.0' }),
            r4: { object: null },
            r5: { object: { text: '{' } },
          },
        },
        [latest]: () => failure(404),
        [next]: () => failure(404),
        [NEW_LIBRARY]: repository('nuevo'),
        [`${NEW_LIBRARY}/branches/main`]: head('n2'),
        [`${NEW_LIBRARY}/contents/package.json`]: { name: '@ana/nuevo', version: '1.0.0' },
        [`${NEW_LIBRARY}/commits`]: ['n2', 'n1'].map((sha) => ({
          sha,
          html_url: `https://github.com/ana/nuevo/commit/${sha}`,
          commit: { message: `Cambio ${sha}`, committer: { date: '2026-12-23T10:00:00Z' } },
        })),
      });
    });

    it('are found in the repositories of the user', async () => {
      expect((await ana.get('/connections/npm/unpublished')).body).toEqual([
        { name: '@ana/nuevo', version: '1.0.0', repository: 'ana/nuevo' },
      ]);
      replies['POST https://api.github.com/graphql'] = () => failure(503);
      expect((await ana.get('/connections/npm/unpublished')).status).toBe(502);
    });

    it('are added with their repository and wait for their first version', async () => {
      const id = await add(await newProject(), request);
      expect(await refresh(id)).toMatchObject({
        name: 'nuevo',
        repository: 'ana/nuevo',
        state: { kind: 'neverPublished' },
        environments: [{ deployed: null, available: { version: '1.0.0', commit: 'n2' } }],
      });
      const pending = (await ana.get(`/components/${id}/pending`)).body;
      expect(pending.map(({ commit }: { commit: string }) => commit)).toEqual(['n2', 'n1']);

      replies[latest] = { name: '@ana/nuevo', version: '0.0.0-stage' };
      expect((await refresh(id)).state).toEqual({ kind: 'neverPublished' });

      replies[next] = { name: '@ana/nuevo', version: '1.0.0-beta.1', gitHead: 'n1' };
      replies[`${NEW_LIBRARY}/compare/n1...n2`] = { status: 'ahead', ahead_by: 1 };
      expect((await refresh(id)).state).toEqual({ kind: 'readyToPublish', version: '1.0.0' });

      replies[latest] = { name: '@ana/nuevo', version: '1.0.0', gitHead: 'n2' };
      expect((await refresh(id)).state).toEqual({ kind: 'upToDate' });

      replies[latest] = replies[next] = () => failure(404);
      expect((await refresh(id)).environments[0]).toMatchObject({
        checkFailure: 'notFound',
        failingProvider: 'npm',
      });
    });

    it('belong to an organization that the account already publishes with', async () => {
      const packages = 'GET https://registry.npmjs.org/-/org/ana/package';
      const manifests = replies['POST https://api.github.com/graphql'];
      const organization = { name: '@tienda/mapas', version: '0.1.0' };
      replies['POST https://api.github.com/graphql'] = { data: { r0: manifest(organization) } };
      replies[`${NEW_LIBRARY}/contents/package.json`] = organization;
      const path = `/projects/${await newProject()}/components`;
      const library = { ...request, packages: ['@tienda/mapas'] };
      expect((await ana.get('/connections/npm/unpublished')).body).toEqual([]);
      expect((await ana.post(path, library)).status).toBe(400);

      replies[packages] = { '@ana/parser': 'write', '@tienda/iconos': 'write' };
      replies['GET https://registry.npmjs.org/-/org/tienda/package'] = {
        '@tienda/iconos': 'write',
      };
      expect((await ana.get('/connections/npm/unpublished')).body).toEqual([
        { ...organization, repository: 'ana/nuevo' },
      ]);
      expect((await ana.post(path, library)).body).toMatchObject([{ name: 'mapas' }]);
      const { npmAccounts } = (await ana.get('/connections/npm')).body;
      expect(npmAccounts).toMatchObject([
        { name: 'ana', inUse: [] },
        { name: 'tienda', inUse: [{ component: 'mapas' }], key: null },
      ]);

      replies['POST https://api.github.com/graphql'] = manifests;
      replies[packages] = () => failure(503);
      expect((await ana.get('/connections/npm/unpublished')).body).toEqual([]);
    });

    it('need a repository that is really theirs', async () => {
      const path = `/projects/${await newProject()}/components`;
      replies[`${NEW_LIBRARY}/contents/package.json`] = { name: '@ana/otro', version: '1.0.0' };
      expect((await ana.post(path, request)).status).toBe(400);
      const several = { ...request, packages: ['@ana/nuevo', '@ana/parser'] };
      expect((await ana.post(path, several)).status).toBe(400);
    });
  });

  it('blame GitHub, not npm, when their repository is out of reach', async () => {
    const id = await add(await newProject(), { target: 'npm', packages: ['@ana/parser'] });
    const access = Object.keys(replies).find((key) => key.endsWith('/access_tokens')) ?? '';
    const answer = replies[access];
    replies[access] = () => failure(422);
    expect(await refresh(id)).toMatchObject({
      repository: 'ana/parser',
      environments: [{ checkFailure: 'permissions', failingProvider: 'github' }],
    });
    expect((await ana.get('/projects')).body[0].components[0]).toMatchObject({
      checkFailure: 'permissions',
      failingProvider: 'github',
    });

    replies[access] = answer;
    expect((await refresh(id)).environments[0]).toMatchObject({
      checkFailure: null,
      failingProvider: null,
    });
  });

  describe('whose npm page names the repository wrongly', () => {
    const RIGHT = `${GITHUB}/repos/ana/priceParser`;
    const access = 'POST https://api.github.com/app/installations/1/access_tokens';

    beforeEach(() => {
      const latest = 'GET https://registry.npmjs.org/@ana%2fparser/latest';
      Object.assign(replies, {
        [latest]: {
          name: '@ana/parser',
          version: '1.0.6',
          gitHead: 'l1',
          repository: { type: 'git', url: 'git+https://github.com/ana/price-parser.git' },
        },
        [access]: ({ body }: Call) =>
          body?.includes('"price-parser"') ? failure(422) : { token: 'ghs_demo' },
        [`${GITHUB}/installation/repositories`]: {
          repositories: [repository('web'), repository('priceParser')],
        },
        [RIGHT]: repository('priceParser'),
        [`${RIGHT}/branches/main`]: head('l3'),
        [`${RIGHT}/contents/package.json`]: { name: '@ana/parser', version: '1.0.7' },
        [`${RIGHT}/compare/l1...l3`]: { status: 'ahead', ahead_by: 2 },
      });
    });

    it('are found under almost the same name, and remembered', async () => {
      const id = await add(await newProject(), { target: 'npm', packages: ['@ana/parser'] });
      const found = {
        repository: 'ana/priceParser',
        state: { kind: 'readyToPublish', version: '1.0.7' },
        environments: [{ checkFailure: null, failingProvider: null }],
      };
      expect(await refresh(id)).toMatchObject(found);

      calls.length = 0;
      expect(await refresh(id)).toMatchObject(found);
      expect(calls.some(({ url }) => url.includes('/installation/repositories'))).toBe(false);
    });

    it('keep failing when the namesake holds another package', async () => {
      replies[`${RIGHT}/contents/package.json`] = { name: '@ana/other', version: '3.0.0' };
      const id = await add(await newProject(), { target: 'npm', packages: ['@ana/parser'] });
      expect(await refresh(id)).toMatchObject({
        repository: 'ana/price-parser',
        environments: [{ checkFailure: 'permissions', failingProvider: 'github' }],
      });
    });
  });

  it.each(['left-pad', '@ana/../left-pad'])(
    'must belong to the connected account: %s',
    async (name) => {
      const request = { target: 'npm', packages: [name] };
      const response = await ana.post(`/projects/${await newProject()}/components`, request);
      expect(response.status).toBe(400);
    },
  );

  it('keep their scope when two accounts share a short name', async () => {
    replies['GET https://registry.npmjs.org/-/org/tienda/package'] = { '@tienda/parser': 'write' };
    await ana.put('/connections/npm', { account: 'tienda' });
    const project = await newProject();
    const packages = ['@ana/parser', '@tienda/parser'];
    const added = await ana.post(`/projects/${project}/components`, { target: 'npm', packages });
    expect(added.body.map(({ name }: { name: string }) => name)).toEqual([
      'parser',
      '@tienda/parser',
    ]);
    const { components } = (await ana.get(`/projects/${project}`)).body;
    expect(
      components.map((component: { package: string }) => component.package).toSorted(),
    ).toEqual(packages);
  });

  it('can come from an account without a scope of its own', async () => {
    replies['GET https://registry.npmjs.org/-/org/ana/package'] = { 'left-pad': 'write' };
    const id = await add(await newProject(), { target: 'npm', packages: ['left-pad'] });
    expect((await ana.get(`/components/${id}`)).body.name).toBe('left-pad');
  });

  describe('the background check', () => {
    const library = (name: string) => ({ target: 'npm', packages: [`@ana/${name}`] });
    const wait = (minutes: number) => {
      clock.now = new Date(clock.now.getTime() + minutes * 60_000);
    };

    async function round() {
      calls.length = 0;
      await refreshOldest(services);
      return new Set(
        calls.map(({ url }) => url).filter((url) => url.includes('registry.npmjs.org')),
      ).size;
    }

    it('waits five minutes between checks of a component', async () => {
      const id = await add(await newProject(), library('parser'));
      await refresh(id);
      wait(4);
      expect(await round()).toBe(0);
      wait(1);
      expect(await round()).toBe(1);
      expect(await round()).toBe(0);
    });

    async function addCopies(project: string, total: number) {
      const copies = Array.from({ length: total }, (_, index) => ({
        id: `copia-${index}`,
        userId: 'ana-id',
        projectId: project,
        name: `copia-${index}`,
        repository: 'ana/parser',
        target: 'npm' as const,
        externalId: `@ana/copia-${index}`,
        createdAt: clock.now,
      }));
      for (const copy of copies) {
        await services.database.insert(components).values(copy);
        await services.database
          .insert(environments)
          .values({ userId: 'ana-id', componentId: copy.id, name: 'pro' });
      }
    }

    it('takes turns, whether the checks work or fail', async () => {
      await addCopies(await newProject(), 30);
      const failing = /[37]$/;
      const checkedAt = new Map<string, number[]>();
      const answer = globalThis.fetch;
      vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
        const name = /copia-\d+/.exec(url)?.[0];
        if (!name) return answer(url, init);
        checkedAt.set(name, [...(checkedAt.get(name) ?? []), clock.now.getTime()]);
        return failing.test(name) ? failure(503) : answer(url.replace(name, 'parser'), init);
      });
      for (let minute = 0; minute < 45; minute += 1) {
        await refreshOldest(services);
        wait(1);
      }
      const checked = await services.database.select().from(environments);
      expect(checked.filter(({ checkFailure }) => checkFailure)).toHaveLength(6);
      expect(checkedAt.size).toBe(30);
      for (const times of checkedAt.values()) {
        expect(times).toHaveLength(3);
        expect((times[1] ?? 0) - (times[0] ?? 0)).toBe(15 * 60_000);
      }
    });

    it('gives way to a running deployment', async () => {
      const id = await add(await newProject(), library('parser'));
      wait(10);
      await services.database.insert(operations).values({
        id: 'op-1',
        userId: 'ana-id',
        componentId: id,
        environment: 'pro',
        kind: 'deploy',
        method: 'workflow',
        trigger: 'manual',
        commit: 'c1',
        title: '',
        status: 'running',
        stages: [],
        createdAt: clock.now,
      });
      expect(await round()).toBe(0);
    });

    it('goes on while a release waits for its approval in npm', async () => {
      const id = await add(await newProject(), library('parser'));
      wait(10);
      const [approval] = releaseStages({ command: 'npm stage publish' });
      await services.database.insert(operations).values({
        id: 'op-1',
        userId: 'ana-id',
        componentId: id,
        environment: 'pro',
        kind: 'deploy',
        method: 'workflow',
        trigger: 'manual',
        commit: 'c1',
        title: '',
        status: 'running',
        stages: approval ? [{ ...approval, status: 'running' }] : [],
        createdAt: clock.now,
      });
      expect(await round()).toBe(1);
    });
  });
});
