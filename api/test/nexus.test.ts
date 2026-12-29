import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { nexusSteps } from '../src/db/schema';
import { nextVersions, onlyAdds } from '../src/domain/nexus-versions';
import { saveIntegration } from '../src/integrations/settings';
import { installedMigrations } from '../src/nexus/releases';
import type { Services } from '../src/services';
import { answerCalls, type Call, failure, pem, type Reply } from './network';
import { type Browser, createTestServices, signIn } from './support';

const API = 'https://api.github.com';
const OFFICIAL = `${API}/repos/ElMaxter99/Nexus-Maxter`;
const COPY = `${API}/repos/lucia/nexus`;
const REQUESTS_AT_ONCE = 50;
const SQL_LEFT = 19;
const HEAD = 'a'.repeat(40);

let services: Services;
let admin: Browser;
let calls: Call[];
let replies: Record<string, Reply>;

const release = (version: string, prerelease = false, body = '') => ({
  tag_name: version,
  draft: false,
  prerelease,
  body,
  published_at: '2026-12-24T10:00:00Z',
});
const run = (id: number, title: string, conclusion: string | null = 'success') => ({
  id,
  path: '.github/workflows/deploy.yml',
  display_title: title,
  status: conclusion ? 'completed' : 'in_progress',
  conclusion,
  html_url: `https://github.com/lucia/nexus/actions/runs/${id}`,
  created_at: '2026-12-18T10:00:00Z',
  updated_at: '2026-12-18T10:03:00Z',
});
const commit = (sha: string, message: string) => ({ sha, commit: { message }, parents: [] });
const comparison = {
  total_commits: 1,
  commits: [commit('c1', 'feat: Auditoría')],
};
const journal = (...tags: string[]) => ({ entries: tags.map((tag) => ({ tag })) });

function answer(changes: Record<string, Reply> = {}) {
  replies = {
    [`GET ${COPY}/installation`]: { id: 5 },
    [`GET ${OFFICIAL}/installation`]: { id: 5 },
    [`POST ${API}/app/installations/5/access_tokens`]: { token: 'ghs_demo' },
    [`GET ${COPY}/actions/workflows/deploy.yml/runs`]: {
      workflow_runs: [run(3, 'Desplegar Nexus v1.2.0'), run(2, 'Desplegar Nexus v1.1.0')],
    },
    [`GET ${OFFICIAL}/actions/workflows/deploy.yml/runs`]: { workflow_runs: [] },
    [`GET ${OFFICIAL}/releases`]: [
      release('v1.4.0', true),
      release('v1.3.0'),
      release('v1.2.0'),
      release('nightly'),
    ],
    [`GET ${OFFICIAL}/compare/v1.2.0...v1.3.0`]: comparison,
    [`GET ${OFFICIAL}/compare/v1.1.0...v1.2.0`]: comparison,
    [`GET ${OFFICIAL}/contents/api/migrations/meta/_journal.json`]: journal(
      ...installedMigrations,
      '0100_new',
      '0101_newer',
    ),
    ...changes,
  };
  answerCalls(calls, replies);
}

async function connectApp() {
  const { text } = await pem('pkcs8');
  answerCalls(calls, {
    [`GET ${API}/app`]: { slug: 'nexus-lucia', client_id: 'Iv1.demo' },
    'POST https://github.com/login/oauth/access_token': { error: 'bad_verification_code' },
  });
  await saveIntegration(services, {
    provider: 'github',
    appId: '123',
    clientId: 'Iv1.demo',
    clientSecret: 'secret',
    privateKey: text,
    webhookSecret: 'hook',
  });
}

const sent = (method: string, url: string) =>
  calls.filter((call) => call.method === method && call.url === url).map(({ body }) => body);

beforeEach(async () => {
  ({ services } = await createTestServices(await createTestDatabase()));
  services.release = { version: 'v1.2.0', repository: 'lucia/nexus' };
  admin = await signIn(services, 'root', 'superadmin');
  calls = [];
  await connectApp();
  calls = [];
  answer();
});
afterEach(() => vi.unstubAllGlobals());

describe('an installation of Nexus', () => {
  it('finds the last definitive version', async () => {
    const { status, body } = await admin.get('/admin/nexus');
    expect(status).toBe(200);
    expect(body).toMatchObject({
      version: 'v1.2.0',
      repository: 'lucia/nexus',
      official: false,
      obstacle: null,
      installedAt: '2026-12-18T10:03:00Z',
      available: {
        version: 'v1.3.0',
        migrations: 2,
        reversible: true,
        notes: { features: [{ title: 'Auditoría' }] },
      },
      previous: { version: 'v1.1.0' },
      unreleased: null,
    });
    expect((await admin.get('/admin/nexus/new-version')).body).toEqual({ version: 'v1.3.0' });
  });

  it('lists the versions that anyone can install', async () => {
    const body = '## Funciones\n\n- Auditoría (#12)\n\n## Arreglos\n\n- La lista no se corta';
    answer({
      [`GET ${OFFICIAL}/releases`]: [
        release('v1.4.0', true),
        release('v1.3.0', false, body),
        release('v1.2.0', false, 'Primera versión'),
      ],
    });
    expect((await admin.get('/admin/nexus')).body.versions).toEqual([
      {
        version: 'v1.3.0',
        publishedAt: '2026-12-24T10:00:00Z',
        notes: {
          features: [{ title: 'Auditoría', pullRequest: 12, commit: '' }],
          fixes: [{ title: 'La lista no se corta', pullRequest: null, commit: '' }],
          others: [],
          truncated: false,
        },
        automatic: false,
      },
      { version: 'v1.2.0', publishedAt: '2026-12-24T10:00:00Z', notes: null, automatic: false },
    ]);
  });

  it('is only for the superadmin', async () => {
    const ana = await signIn(services, 'ana');
    expect((await ana.get('/admin/nexus')).status).toBe(403);
    expect((await ana.post('/admin/nexus/deployments', { version: 'v1.3.0' })).status).toBe(403);
  });

  it('reads the official repository without a token when GitHub rejects it', async () => {
    answer({
      [`GET ${OFFICIAL}/releases`]: ({ headers }: Call) =>
        headers.has('authorization') ? failure(403) : [release('v1.3.0')],
    });
    expect((await admin.get('/admin/nexus')).body.available.version).toBe('v1.3.0');
    const compared = calls.find(({ url }) => url.includes('/compare/v1.2.0'));
    expect(compared?.headers.has('authorization')).toBe(false);
  });

  it('says what keeps it from finding versions', async () => {
    answer({ [`GET ${COPY}/installation`]: failure(404) });
    expect((await admin.get('/admin/nexus')).body).toMatchObject({
      obstacle: 'access',
      accessUrl: 'https://github.com/apps/nexus-lucia/installations/new',
      version: 'v1.2.0',
    });
    answer({ [`GET ${OFFICIAL}/releases`]: failure(500) });
    expect((await admin.get('/admin/nexus')).body.obstacle).toBe('unavailable');
    expect((await admin.get('/admin/nexus/new-version')).body).toEqual({ version: null });
    services.release.repository = null;
    expect((await admin.get('/admin/nexus')).body.obstacle).toBe('repository');
  });

  it('launches the workflow of its own repository', async () => {
    answer({
      [`POST ${COPY}/actions/workflows/deploy.yml/dispatches`]: { workflow_run_id: 9 },
    });
    expect(await admin.post('/admin/nexus/deployments', { version: 'v1.3.0' })).toMatchObject({
      status: 202,
      body: { id: '9' },
    });
    const [body] = sent('POST', `${COPY}/actions/workflows/deploy.yml/dispatches`);
    expect(JSON.parse(body ?? '')).toMatchObject({ ref: 'master', inputs: { version: 'v1.3.0' } });
    const token = JSON.parse(sent('POST', `${API}/app/installations/5/access_tokens`)[0] ?? '');
    expect(token).toEqual({
      permissions: { actions: 'write', contents: 'read' },
      repositories: ['nexus'],
    });
    const { entries } = (await admin.get('/admin/audit/activity')).body;
    expect(entries[0]).toMatchObject({ summary: 'Despliegue de Nexus v1.3.0' });
  });

  it('goes back to the version it had, and to no other', async () => {
    answer({
      [`POST ${COPY}/actions/workflows/deploy.yml/dispatches`]: { workflow_run_id: 9 },
    });
    const deploy = (version: string) => admin.post('/admin/nexus/deployments', { version });
    expect((await deploy('v1.1.0')).status).toBe(202);
    for (const version of ['v1.0.0', 'v1.2.0', 'v1.4.0', 'v9.0.0']) {
      expect((await deploy(version)).body).toEqual({ code: 'notSupported', reason: 'version' });
    }
    expect((await deploy('v1.3.0; echo')).body.code).toBe('invalidRequest');
  });

  it('waits for the deployment that is running', async () => {
    answer({
      [`GET ${COPY}/actions/workflows/deploy.yml/runs`]: {
        workflow_runs: [run(8, 'Desplegar Nexus v1.3.0', null)],
      },
    });
    const { body } = await admin.post('/admin/nexus/deployments', { version: 'v1.3.0' });
    expect(body.code).toBe('deploymentInProgress');
  });

  it('asks again who it is after a while', async () => {
    services.now = () => new Date('2026-12-24T20:00:00Z');
    const { body } = await admin.post('/admin/nexus/deployments', { version: 'v1.3.0' });
    expect(body.code).toBe('confirmationRequired');
  });

  it('cannot create versions', async () => {
    expect((await admin.get('/admin/nexus/versions/next')).body.code).toBe('notSupported');
    const { body } = await admin.post('/admin/nexus/versions', { version: 'v1.3.1', commit: HEAD });
    expect(body.code).toBe('notSupported');
  });
});

describe('a deployment of Nexus', () => {
  const steps = (...found: [string, string | null][]) =>
    found.map(([name, conclusion]) => ({
      name,
      status: conclusion ? 'completed' : 'queued',
      conclusion,
    }));

  const follow = async (conclusion: string | null, found: [string, string | null][]) => {
    const current = run(9, 'Desplegar Nexus v1.3.0', conclusion);
    answer({
      [`GET ${COPY}/actions/runs/9`]: current,
      [`GET ${COPY}/actions/runs/9/jobs`]: {
        jobs: [
          {
            name: 'deploy',
            status: conclusion ? 'completed' : 'in_progress',
            conclusion,
            steps: steps(...found),
          },
        ],
      },
      [`GET ${COPY}/actions/workflows/deploy.yml/runs`]: {
        workflow_runs: [current, run(3, 'Desplegar Nexus v1.2.0')],
      },
    });
    return (await admin.get('/admin/nexus/deployments/9')).body;
  };

  it('is followed phase by phase', async () => {
    const body = await follow(null, [
      ['Comprobar el token de Cloudflare', 'success'],
      ['Comprobar la versión', 'success'],
      ['Comprobar la CI', 'skipped'],
      ['Preparar Nexus · Descargar', 'success'],
      ['Preparar Nexus · Compilar', null],
      ['Actualizar la base de datos', null],
    ]);
    expect(body).toMatchObject({ version: 'v1.3.0', from: 'v1.2.0', status: 'running' });
    expect(body.phases.map(({ status }: { status: string }) => status)).toEqual([
      'succeeded',
      'running',
      'waiting',
      'waiting',
      'waiting',
    ]);
  });

  it('tells an expired token from a version that does not answer', async () => {
    expect(
      await follow('failure', [['Comprobar el token de Cloudflare', 'failure']]),
    ).toMatchObject({ status: 'failed', reason: 'token', returned: false });
    expect(
      await follow('failure', [
        ['Comprobar el token de Cloudflare', 'success'],
        ['Comprobar que responde', 'failure'],
        ['Volver a la versión anterior', 'success'],
      ]),
    ).toMatchObject({ status: 'failed', reason: null, returned: true });
  });

  it('is not any other workflow', async () => {
    answer({
      [`GET ${COPY}/actions/runs/7`]: { ...run(7, 'CI'), path: '.github/workflows/ci.yml' },
      [`GET ${COPY}/actions/runs/7/jobs`]: { jobs: [] },
    });
    expect((await admin.get('/admin/nexus/deployments/7')).status).toBe(404);
  });
});

describe('the official repository', () => {
  const manifest = '{\n  "name": "nexus",\n  "version": "1.3.0"\n}\n';

  const official = (changes: Record<string, Reply> = {}) =>
    answer({
      [`GET ${OFFICIAL}/releases`]: [release('v1.3.0')],
      [`GET ${OFFICIAL}/branches/master`]: { commit: { sha: HEAD } },
      [`GET ${OFFICIAL}/contents/package.json`]: () => new Response(manifest),
      [`GET ${OFFICIAL}/contents/package-lock.json`]: failure(404),
      [`GET ${OFFICIAL}/contents/CHANGELOG.md`]: failure(404),
      [`GET ${OFFICIAL}/actions/workflows/ci.yml/runs`]: {
        workflow_runs: [{ status: 'completed', conclusion: 'success' }],
      },
      [`GET ${OFFICIAL}/git/matching-refs/tags/v`]: [{ ref: 'refs/tags/v1.3.0' }],
      [`GET ${OFFICIAL}/compare/v1.3.0...master`]: comparison,
      [`GET ${OFFICIAL}/compare/v1.3.0...${HEAD}`]: comparison,
      [`GET ${OFFICIAL}/contents/api/migrations/meta/_journal.json`]: ({ url }: Call) =>
        url.endsWith(HEAD) ? journal('0000_a', '0001_b') : journal('0000_a'),
      [`GET ${OFFICIAL}/contents/api/migrations/0001_b.sql`]: () =>
        new Response('ALTER TABLE `users` ADD `nick` text;'),
      [`GET ${OFFICIAL}/git/commits/${HEAD}`]: { tree: { sha: 'tree' } },
      [`POST ${OFFICIAL}/git/trees`]: { sha: 'tree2' },
      [`POST ${OFFICIAL}/git/commits`]: { sha: 'b'.repeat(40) },
      [`GET ${OFFICIAL}`]: { node_id: 'R_1' },
      [`POST ${OFFICIAL}/releases`]: { id: 77 },
      [`PATCH ${OFFICIAL}/releases/77`]: { id: 77 },
      [`DELETE ${OFFICIAL}/releases/77`]: () => new Response(null, { status: 204 }),
      [`POST ${API}/graphql`]: { data: {} },
      ...changes,
    });

  const create = (version = 'v1.4.0', commit = HEAD) =>
    admin.post('/admin/nexus/versions', { version, commit });

  beforeEach(() => {
    services.release = { version: 'v1.3.0', repository: 'ElMaxter99/Nexus-Maxter' };
    official();
  });

  it('shows what has no version yet and what is created', async () => {
    expect((await admin.get('/admin/nexus')).body).toMatchObject({
      official: true,
      definitive: true,
      available: null,
      unreleased: { features: [{ title: 'Auditoría' }] },
    });
    official({
      [`GET ${OFFICIAL}/releases`]: [release('v1.4.0', true), release('v1.3.0')],
      [`GET ${OFFICIAL}/compare/v1.4.0...master`]: { total_commits: 0, commits: [] },
      [`GET ${OFFICIAL}/compare/v1.3.0...v1.4.0`]: comparison,
    });
    expect((await admin.get('/admin/nexus')).body.available.version).toBe('v1.4.0');
  });

  it('checks the next version', async () => {
    expect((await admin.get('/admin/nexus/versions/next')).body).toMatchObject({
      commit: HEAD,
      last: 'v1.3.0',
      ci: 'passed',
      migrations: 1,
      versions: [
        { increment: 'patch', version: 'v1.3.1', free: true, compatible: true },
        { increment: 'minor', version: 'v1.4.0', free: true, compatible: true },
        { increment: 'major', version: 'v2.0.0', free: true, compatible: true },
      ],
    });
  });

  it('creates the number, the tag and the release', async () => {
    expect(await create()).toMatchObject({ status: 201, body: { version: 'v1.4.0' } });
    const [tree] = sent('POST', `${OFFICIAL}/git/trees`);
    expect(JSON.parse(tree ?? '').tree[0].content).toContain('"version": "1.4.0"');
    expect(JSON.parse(tree ?? '').tree[1]).toMatchObject({
      path: 'CHANGELOG.md',
      content: expect.stringMatching(
        /^# Changelog\n\n## \[v1\.4\.0\] - \d{4}-\d{2}-\d{2}\n### Funciones\n- Auditoría\n$/,
      ),
    });
    const [mutation] = sent('POST', `${API}/graphql`);
    expect(JSON.parse(mutation ?? '').variables.input.refUpdates).toMatchObject([
      { name: 'refs/heads/master', beforeOid: HEAD },
      { name: 'refs/tags/v1.4.0', beforeOid: '0'.repeat(40) },
    ]);
    const [draft] = sent('POST', `${OFFICIAL}/releases`);
    expect(JSON.parse(draft ?? '')).toMatchObject({
      prerelease: true,
      body: '## Funciones\n\n- Auditoría',
    });
    expect(sent('PATCH', `${OFFICIAL}/releases/77`)).toEqual(['{"draft":false}']);
  });

  describe('and deploys it at once', () => {
    const RUNS = `GET ${OFFICIAL}/actions/workflows/deploy.yml/runs`;
    const DISPATCH = `${OFFICIAL}/actions/workflows/deploy.yml/dispatches`;
    const both = () =>
      admin.post('/admin/nexus/versions', { version: 'v1.4.0', commit: HEAD, deploy: true });

    it('without waiting for anyone to ask for it', async () => {
      official({ [RUNS]: { workflow_runs: [] }, [`POST ${DISPATCH}`]: { workflow_run_id: 9 } });
      expect(await both()).toMatchObject({
        status: 201,
        body: { version: 'v1.4.0', deployment: { id: '9' } },
      });
      expect(JSON.parse(sent('POST', DISPATCH)[0] ?? '').inputs).toEqual({ version: 'v1.4.0' });
      expect(calls.length).toBeLessThan(REQUESTS_AT_ONCE - SQL_LEFT);
      const steps = await services.database.select().from(nexusSteps).orderBy(nexusSteps.kind);
      expect(steps).toMatchObject([
        { kind: 'create', version: 'v1.4.0', deploymentId: null, username: 'root' },
        { kind: 'deploy', version: 'v1.4.0', deploymentId: '9', username: 'root' },
      ]);
    });

    it('and tells when it is only created', async () => {
      official({ [RUNS]: { workflow_runs: [run(8, 'Desplegar Nexus v1.3.0', null)] } });
      expect((await both()).body).toEqual({
        version: 'v1.4.0',
        problem: { code: 'deploymentInProgress', details: {} },
      });
      expect(sent('POST', DISPATCH)).toEqual([]);
    });
  });

  it('leaves nothing behind when master moves', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await create('v1.4.0', 'c'.repeat(40))).body.code).toBe('repositoryChanged');
    expect(sent('POST', `${OFFICIAL}/releases`)).toEqual([]);
    official({ [`POST ${API}/graphql`]: { errors: [{ message: 'stale' }] } });
    expect((await create()).body.code).toBe('repositoryChanged');
    expect(sent('DELETE', `${OFFICIAL}/releases/77`)).toHaveLength(1);
    expect(sent('PATCH', `${OFFICIAL}/releases/77`)).toEqual([]);
  });

  it('is not created without knowing what has changed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    official({ [`GET ${OFFICIAL}/compare/v1.3.0...${HEAD}`]: failure(404) });
    expect((await admin.get('/admin/nexus/versions/next')).status).toBeGreaterThanOrEqual(400);
    expect((await create()).status).toBeGreaterThanOrEqual(400);
    expect(sent('POST', `${OFFICIAL}/releases`)).toEqual([]);
    expect(sent('POST', `${API}/graphql`)).toEqual([]);
  });

  it('needs the CI, a free number and a compatible database', async () => {
    official({
      [`GET ${OFFICIAL}/actions/workflows/ci.yml/runs`]: {
        workflow_runs: [{ status: 'completed', conclusion: 'failure' }],
      },
    });
    expect((await create()).body.code).toBe('checksFailed');
    official({ [`GET ${OFFICIAL}/git/matching-refs/tags/v`]: [{ ref: 'refs/tags/v1.4.0' }] });
    expect((await create()).body.code).toBe('checksFailed');
    official({
      [`GET ${OFFICIAL}/contents/api/migrations/0001_b.sql`]: () =>
        new Response('DROP TABLE `users`;'),
    });
    expect((await create()).body.code).toBe('checksFailed');
    expect((await create('v2.0.0')).status).toBe(201);
    expect((await create('v3.0.0')).body.code).toBe('checksFailed');
  });
});

describe('the CI of the official repository', () => {
  const RUNS = `${OFFICIAL}/actions/workflows/ci.yml/runs`;
  const ci = (id: number, status: string, conclusion: string | null = null, changes = {}) => ({
    id,
    path: '.github/workflows/ci.yml',
    event: 'push',
    display_title: 'Merge pull request #76 from lucia/history',
    head_branch: 'master',
    head_sha: HEAD,
    head_commit: { message: 'Merge pull request #76 from lucia/history\n\nfeat: Historial' },
    status,
    conclusion,
    run_started_at: '2026-12-28T07:00:00Z',
    updated_at: '2026-12-28T07:17:00Z',
    html_url: `https://github.com/ElMaxter99/Nexus-Maxter/actions/runs/${id}`,
    ...changes,
  });
  const job = (name: string, minutes: number | null, conclusion = 'success', changes = {}) => ({
    id: 11,
    run_id: 1,
    name,
    status: minutes === null ? 'in_progress' : 'completed',
    conclusion: minutes === null ? null : conclusion,
    started_at: '2026-12-28T07:00:00Z',
    completed_at: minutes === null ? null : `2026-12-28T07:${String(minutes).padStart(2, '0')}:00Z`,
    ...changes,
  });
  const runs =
    (own: unknown[], recent: unknown[]) =>
    ({ url }: Call) => ({ workflow_runs: url.includes('head_sha') ? own : recent });

  beforeEach(() => {
    services.release = { version: 'v1.3.0', repository: 'ElMaxter99/Nexus-Maxter' };
  });

  it('tells the one of the next version from the others', async () => {
    const own = ci(1, 'in_progress');
    answer({
      [`GET ${RUNS}`]: runs(
        [own],
        [
          own,
          ci(2, 'queued', null, {
            event: 'pull_request',
            display_title: 'fix: quitar el zoom',
            head_branch: 'fix/zoom',
          }),
          ci(3, 'completed', 'success'),
        ],
      ),
      [`GET ${OFFICIAL}/actions/runs/1/jobs`]: {
        jobs: [job('api', 3, 'success', { steps: [job('Run npm test', 2)] }), job('web', null)],
      },
    });
    const { status, body } = await admin.get(`/admin/nexus/ci?commit=${HEAD}`);
    expect(status).toBe(200);
    expect(body.current).toMatchObject({
      id: '1',
      title: 'Historial',
      status: 'running',
      finishedAt: null,
      jobs: [
        {
          id: '11',
          name: 'api',
          status: 'succeeded',
          isRetryable: false,
          steps: [{ name: 'Run npm test', status: 'succeeded' }],
        },
        { name: 'web', status: 'running', finishedAt: null },
      ],
    });
    expect(body.others).toHaveLength(1);
    expect(body.others[0]).toMatchObject({
      id: '2',
      title: 'Quitar el zoom',
      branch: 'fix/zoom',
      status: 'queued',
    });
    expect((await admin.get('/admin/nexus/ci?commit=x')).body.code).toBe('invalidRequest');
  });

  it('takes the usual time from the last ones in green', async () => {
    answer({
      [`GET ${RUNS}`]: { workflow_runs: [1, 2, 3].map((id) => ci(id, 'completed', 'success')) },
      [`GET ${OFFICIAL}/actions/runs/1/jobs`]: {
        jobs: [job('api', 3), job('web', 21, 'success', { steps: [job('Run e2e', 14)] })],
      },
      [`GET ${OFFICIAL}/actions/runs/2/jobs`]: { jobs: [job('api', 2), job('web', 16)] },
      [`GET ${OFFICIAL}/actions/runs/3/jobs`]: { jobs: [job('api', 4), job('web', 15)] },
    });
    expect((await admin.get('/admin/nexus/ci/usual')).body).toEqual({
      total: 960,
      jobs: { api: 180, web: 960 },
      steps: { api: {}, web: { 'Run e2e': 840 } },
    });
    answer({ [`GET ${RUNS}`]: { workflow_runs: [] } });
    expect((await admin.get('/admin/nexus/ci/usual')).body).toEqual({
      total: null,
      jobs: {},
      steps: {},
    });
  });

  it('cuts one that is running and repeats one that is not', async () => {
    const url = `${OFFICIAL}/actions/runs/1`;
    const accepted = () => new Response(null, { status: 202 });
    const actions = {
      [`POST ${url}/cancel`]: accepted,
      [`POST ${url}/rerun`]: accepted,
      [`POST ${url}/rerun-failed-jobs`]: accepted,
    };
    answer({ [`GET ${url}`]: ci(1, 'in_progress'), ...actions });
    expect((await admin.post('/admin/nexus/ci/1/cancel', {})).status).toBe(202);
    expect(sent('POST', `${url}/cancel`)).toHaveLength(1);
    expect((await admin.post('/admin/nexus/ci/1/retry', {})).body.code).toBe('alreadyDone');
    const { entries } = (await admin.get('/admin/audit/activity')).body;
    expect(entries[0]).toMatchObject({ summary: 'CI de «Historial» cortada' });

    answer({ [`GET ${url}`]: ci(1, 'completed', 'cancelled'), ...actions });
    expect((await admin.post('/admin/nexus/ci/1/cancel', {})).body.code).toBe('alreadyDone');
    expect((await admin.post('/admin/nexus/ci/1/retry', {})).status).toBe(202);
    expect(sent('POST', `${url}/rerun`)).toHaveLength(1);
    answer({ [`GET ${url}`]: ci(1, 'completed', 'failure'), ...actions });
    const unfinished = { scope: 'unfinished' };
    expect((await admin.post('/admin/nexus/ci/1/retry', unfinished)).status).toBe(202);
    expect(sent('POST', `${url}/rerun-failed-jobs`)).toHaveLength(1);
    const unknown = await admin.post('/admin/nexus/ci/1/retry', { scope: 'x' });
    expect(unknown.body.code).toBe('invalidRequest');
  });

  it('repeats only a job that did not pass, once its run is over', async () => {
    const run = `GET ${OFFICIAL}/actions/runs/1`;
    const repeat = (id = 11) => admin.post(`/admin/nexus/ci/1/jobs/${id}/retry`, {});
    const replies = {
      [`GET ${OFFICIAL}/actions/jobs/11`]: job('safari', 25, 'cancelled'),
      [`GET ${OFFICIAL}/actions/jobs/12`]: job('api', 3, 'success', { id: 12 }),
      [`GET ${OFFICIAL}/actions/jobs/13`]: job('safari', 3, 'failure', { id: 13, run_id: 2 }),
      [`GET ${OFFICIAL}/actions/jobs/14`]: () => new Response(null, { status: 404 }),
      [`POST ${OFFICIAL}/actions/jobs/11/rerun`]: () => new Response(null, { status: 201 }),
    };
    answer({ ...replies, [run]: ci(1, 'in_progress') });
    expect((await repeat()).body.code).toBe('alreadyDone');

    answer({
      ...replies,
      [run]: ci(1, 'completed', 'cancelled'),
      [`GET ${RUNS}`]: runs([ci(1, 'completed', 'cancelled')], []),
      [`GET ${run.slice(4)}/jobs`]: { jobs: [job('api', 3), job('safari', 25, 'cancelled')] },
    });
    const { current } = (await admin.get(`/admin/nexus/ci?commit=${HEAD}`)).body;
    expect(current.jobs).toMatchObject([
      { name: 'api', isCut: false, isRetryable: false },
      { name: 'safari', isCut: true, isRetryable: true },
    ]);
    expect((await repeat()).status).toBe(202);
    expect(sent('POST', `${OFFICIAL}/actions/jobs/11/rerun`)).toHaveLength(1);
    const { entries } = (await admin.get('/admin/audit/activity')).body;
    expect(entries[0]).toMatchObject({ summary: 'CI de «Historial» repetida: safari' });
    expect((await repeat(12)).body.code).toBe('alreadyDone');
    expect((await repeat(13)).body.code).toBe('notFound');
    expect((await repeat(14)).body.code).toBe('notFound');
  });

  it('touches no other workflow and no other installation', async () => {
    const url = `${OFFICIAL}/actions/runs/7`;
    answer({ [`GET ${url}`]: { ...ci(7, 'in_progress'), path: '.github/workflows/deploy.yml' } });
    expect((await admin.post('/admin/nexus/ci/7/cancel', {})).status).toBe(404);
    expect(sent('POST', `${url}/cancel`)).toEqual([]);
    services.release.repository = 'lucia/nexus';
    expect((await admin.post('/admin/nexus/ci/7/cancel', {})).body.code).toBe('notSupported');
  });
});

describe('what Nexus is doing', () => {
  const activity = async () => (await admin.get('/admin/nexus/activity')).body;
  const deployments = (...runs: object[]) => ({ workflow_runs: runs });
  const steps = [
    { name: 'Comprobar la versión', status: 'completed', conclusion: 'success' },
    { name: 'Preparar Nexus', status: 'in_progress', conclusion: null },
  ];
  const deploying = (repository: string, version: string, installed: string) => ({
    [`GET ${repository}/actions/workflows/deploy.yml/runs`]: deployments(
      run(9, `Desplegar Nexus ${version}`, null),
      run(8, 'Desplegar Nexus v1.2.5', 'failure'),
      run(7, `Desplegar Nexus ${installed}`),
    ),
    [`GET ${repository}/actions/runs/9`]: run(9, `Desplegar Nexus ${version}`, null),
    [`GET ${repository}/actions/runs/9/jobs`]: {
      jobs: [{ name: 'deploy', status: 'in_progress', conclusion: null, steps }],
    },
  });
  const ci = (status: string, conclusion: string | null) => ({
    [`GET ${OFFICIAL}/actions/workflows/ci.yml/runs`]: deployments({
      id: 1,
      path: '.github/workflows/ci.yml',
      event: 'push',
      display_title: 'Historial',
      head_branch: 'master',
      head_sha: HEAD,
      status,
      conclusion,
      run_started_at: '2026-12-28T07:00:00Z',
      updated_at: '2026-12-28T07:17:00Z',
      html_url: 'https://github.com/ElMaxter99/Nexus-Maxter/actions/runs/1',
    }),
  });

  it('is nothing when no deployment is running', async () => {
    expect(await activity()).toEqual({ deployment: null, ci: null });
  });

  it('tells the deployment that is running and how long they take', async () => {
    answer(deploying(COPY, 'v1.3.0', 'v1.2.0'));
    expect((await activity()).deployment).toMatchObject({
      id: '9',
      version: 'v1.3.0',
      returning: false,
      startedAt: '2026-12-18T10:00:00Z',
      usual: 180,
      phases: [
        { name: 'check', status: 'succeeded' },
        { name: 'prepare', status: 'running' },
        { status: 'waiting' },
        { status: 'waiting' },
        { status: 'waiting' },
      ],
    });
    answer(deploying(COPY, 'v1.1.0', 'v1.2.0'));
    expect((await activity()).deployment).toMatchObject({ version: 'v1.1.0', returning: true });
  });

  it('follows the CI of master in the official repository', async () => {
    services.release = { version: 'v1.3.0', repository: 'ElMaxter99/Nexus-Maxter' };
    answer(ci('in_progress', null));
    expect((await activity()).ci).toEqual({
      commit: HEAD,
      status: 'running',
      startedAt: '2026-12-28T07:00:00Z',
      finishedAt: null,
      failed: [],
    });
    answer({
      ...ci('completed', 'failure'),
      [`GET ${OFFICIAL}/actions/runs/1/jobs`]: {
        jobs: [
          { id: 11, run_id: 1, name: 'api', status: 'completed', conclusion: 'success' },
          { id: 12, run_id: 1, name: 'safari', status: 'completed', conclusion: 'failure' },
        ],
      },
    });
    expect((await activity()).ci).toMatchObject({ status: 'failed', failed: ['safari'] });
  });

  it('is only for the superadmin', async () => {
    const lucia = await signIn(services, 'lucia');
    expect((await lucia.get('/admin/nexus/activity')).status).toBe(403);
  });
});

describe('the rules of the versions', () => {
  const versionsAfter = (released: string | null, written: string) =>
    nextVersions(released, written).map(({ version }) => version);

  it('continue from the last one, or from the number already written', () => {
    expect(versionsAfter('v1.3.0', 'v1.3.0')).toEqual(['v1.3.1', 'v1.4.0', 'v2.0.0']);
    expect(versionsAfter('v1.3.0', 'v1.4.0')).toEqual(['v1.4.1', 'v1.4.0', 'v2.0.0']);
    expect(versionsAfter(null, 'v1.0.0')).toEqual(['v1.0.1', 'v1.1.0', 'v2.0.0']);
  });

  it.each([
    ['ALTER TABLE `users` ADD `nick` text;', true],
    ['CREATE TABLE `a` (`b` text REFERENCES c ON DELETE cascade);', true],
    ['DROP TABLE `users`;ALTER TABLE `__new_users` RENAME TO `users`;', true],
    [
      'ALTER TABLE `users` DROP COLUMN `email`;ALTER TABLE `users` RENAME COLUMN `other` TO `email`;',
      true,
    ],
    ['DROP TABLE `users`;', false],
    ['ALTER TABLE `users` DROP COLUMN `email`;', false],
    ['ALTER TABLE `users` RENAME COLUMN `email` TO `mail`;', false],
    ['ALTER TABLE `users` RENAME TO `people`;', false],
    ['DELETE FROM `users`;', false],
  ])('see if a migration only adds: %s', (migration, adds) => {
    expect(onlyAdds(migration)).toBe(adds);
  });
});
