import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { activity, components, environments, operations, versions } from '../src/db/schema';
import type { VersionCheck } from '../src/domain/version-plan';
import type { CiJob } from '../src/operations/ci-runs';
import type { Services } from '../src/services';
import type { gitRepository } from './git-repository';
import { answerCalls, type Call, type Reply } from './network';
import { type Browser, createTestServices, signIn } from './support';
import { checkRuns, manifest, REPO, seedVersionedApi, settings } from './versioned-api';

let services: Services;
let clock: { now: Date };
let ana: Browser;
let calls: Call[];
let others: Record<string, Reply>;
let git: ReturnType<typeof gitRepository>;

const run = (changes: object = {}) => ({
  id: 90,
  status: 'in_progress',
  conclusion: null,
  run_attempt: 1,
  event: 'push',
  head_branch: 'v1.3.0',
  display_title: 'Versión 1.3.0',
  created_at: '2026-12-25T16:00:00Z',
  html_url: 'https://github.com/demo/api/actions/runs/90',
  ...changes,
});

const configure = (changes: object = {}) =>
  ana.put('/components/api/version/settings', { ...settings, ...changes });
const start = (body: object = {}) => ana.post('/components/api/version/rehearsals', body);
const advance = (id: string) => ana.post(`/versions/${id}/advance`, {});
const create = (id: string, body: object = {}) =>
  ana.post(`/versions/${id}/create`, { confirmation: 'PRO', ...body });
const statuses = (checks: { name: string; status: string }[]) =>
  Object.fromEntries(checks.map(({ name, status }) => [name, status])) as Partial<
    Record<VersionCheck['name'], string>
  >;

async function rehearse(body: object = {}) {
  let { body: version } = await start(body);
  while (version.status === 'rehearsing') ({ body: version } = await advance(version.id));
  return version;
}

beforeEach(async () => {
  ({ services, clock } = await createTestServices(await createTestDatabase()));
  ana = await signIn(services, 'ana');
  git = await seedVersionedApi(services);

  calls = [];
  others = {
    'POST https://api.github.com/app/installations/1/access_tokens': { token: 'ghs_demo' },
    [`GET ${REPO}/actions/runs`]: { workflow_runs: [] },
    [`GET ${REPO}/commits/${git.heads.develop}/check-runs`]: checkRuns('success'),
    [`GET ${REPO}/commits/${git.heads.develop}/status`]: { state: 'pending', total_count: 0 },
  };
  answerCalls(calls, git.replies(others));
});

afterEach(() => vi.unstubAllGlobals());

describe('how versions are created', () => {
  it('suggests what the repository already has', async () => {
    const { body } = await ana.get('/components/api/version/settings');
    expect(body).toEqual({
      settings,
      saved: false,
      branches: ['main', 'staging', 'develop'],
      manifests: ['package.json'],
      workflows: ['deploy-pro.yml'],
    });
    expect((await ana.get('/components/api/version')).body).toBeNull();
    expect((await start()).body).toMatchObject({ code: 'notSupported' });
  });

  it('publishes in the main branch when the default one is develop', async () => {
    const { database } = services;
    await database
      .update(environments)
      .set({ branch: 'develop' })
      .where(eq(environments.name, 'pro'));
    const { body } = await ana.get('/components/api/version/settings');
    expect(body.settings).toEqual(settings);
  });

  it('keeps what was chosen, without aligning a branch with itself', async () => {
    expect((await configure({ align: ['develop', 'main', 'develop'] })).status).toBe(204);
    const saved = { ...settings, align: ['develop'] };
    expect((await ana.get('/components/api/version/summary')).body).toEqual(saved);
    expect((await ana.get('/components/api/version/settings')).body).toMatchObject({
      settings: saved,
      saved: true,
    });
  });

  it('belongs to its owner', async () => {
    await configure();
    const { body: version } = await start();
    const bea = await signIn(services, 'bea');
    for (const path of ['/components/api/version', `/versions/${version.id}`]) {
      expect((await bea.get(path)).status).toBe(404);
    }
    expect((await bea.post(`/versions/${version.id}/advance`, {})).status).toBe(404);
    const creation = await bea.post(`/versions/${version.id}/create`, { confirmation: 'PRO' });
    expect(creation.status).toBe(404);
  });
});

describe('the next version', () => {
  it('is the one that package.json already has', async () => {
    await configure();
    const { body } = await ana.get('/components/api/version');
    expect(body).toMatchObject({ source: 'develop', latest: 'v1.2.0', tag: 'v1.3.0' });
    expect(body.commits).toHaveLength(2);
  });

  it('is still to be chosen when nobody has changed the number', async () => {
    git.files['package.json'] = manifest('1.2.0');
    await configure();
    expect((await ana.get('/components/api/version')).body).toMatchObject({ tag: null });
    expect((await ana.get('/projects/shop/versions')).body).toEqual({});
  });

  it('is what production is compared with, and not what PRE has', async () => {
    const run = (id: number, sha: string) => ({
      workflow_runs: [
        {
          id,
          event: 'push',
          status: 'completed',
          conclusion: 'success',
          head_branch: 'main',
          head_sha: sha,
          display_title: 'Cambio',
          html_url: `https://github.com/demo/api/actions/runs/${id}`,
          created_at: '2026-12-25T10:00:00Z',
        },
      ],
    });
    Object.assign(others, {
      [`GET ${REPO}/actions/workflows/deploy-pre.yml/runs`]: run(1, git.heads.staging ?? ''),
      [`GET ${REPO}/actions/workflows/deploy-pro.yml/runs`]: run(2, git.heads.main ?? ''),
    });
    others[`GET ${REPO}/tags`] = [];
    for (const branch of ['staging', 'develop']) {
      others[`GET ${REPO}/branches/${branch}`] = () => ({ commit: { sha: git.heads[branch] } });
    }
    const refreshed = async () => (await ana.post('/components/api/refresh')).body;
    expect(await refreshed()).toMatchObject({
      versionSource: null,
      state: { kind: 'pending', commits: 1 },
    });

    await configure();
    expect((await ana.get('/components/api')).body).toMatchObject({
      versionSource: 'develop',
      state: { kind: 'pending', commits: 2 },
      environments: [{}, { available: { commit: git.heads.staging } }],
    });
    expect((await ana.get('/components/api/pending')).body).toHaveLength(2);

    git.heads.develop = git.heads.main ?? '';
    expect((await refreshed()).state).toEqual({ kind: 'upToDate' });
    expect((await ana.get('/projects')).body[0].components[0].state).toEqual({ kind: 'upToDate' });
  });

  it('is told in the project once its versions are configured', async () => {
    expect((await ana.get('/projects/shop/versions')).body).toEqual({});
    await configure();
    expect((await ana.get('/projects/shop/versions')).body).toEqual({ api: 'v1.3.0' });
    const bea = await signIn(services, 'bea');
    expect((await bea.get('/projects/shop/versions')).status).toBe(404);
  });
});

describe('the CI of the next version', () => {
  const ci = (id: number, status: string, conclusion: string | null = null, changes = {}) => ({
    id,
    name: 'CI',
    path: '.github/workflows/ci.yml',
    event: 'push',
    display_title: 'feat: Pagos con Bizum',
    head_branch: 'develop',
    head_sha: git.heads.develop,
    status,
    conclusion,
    run_started_at: '2026-12-25T16:00:00Z',
    updated_at: '2026-12-25T16:08:00Z',
    html_url: `https://github.com/demo/api/actions/runs/${id}`,
    ...changes,
  });
  const job = (name: string, minutes: number | null, conclusion = 'success', id = 11) => ({
    id,
    run_id: 1,
    name,
    status: minutes === null ? 'in_progress' : 'completed',
    conclusion: minutes === null ? null : conclusion,
    started_at: '2026-12-25T16:00:00Z',
    completed_at: minutes === null ? null : `2026-12-25T16:0${minutes}:00Z`,
  });
  const answerRuns = (own: unknown[], recent: unknown[] = own) => {
    others[`GET ${REPO}/actions/runs`] = ({ url }: Call) => ({
      workflow_runs: url.includes('head_sha') ? own : recent,
    });
  };
  const answerExternal = (checks: unknown[], statuses: unknown[] = []) => {
    const commit = `GET ${REPO}/commits/${git.heads.develop}`;
    others[`${commit}/check-runs`] = { check_runs: checks };
    others[`${commit}/status`] = { state: 'pending', total_count: statuses.length, statuses };
  };
  const path = (end = '') => `/components/api/version/ci${end}`;
  const look = () => ana.get(path(`?commit=${git.heads.develop}`));
  const change = (action: string, body = {}) =>
    ana.post(path(`/${git.heads.develop}/${action}`), body);
  const posted = (end: string) =>
    calls.filter(({ method, url }) => method === 'POST' && url.endsWith(end));
  const accept = (...ends: string[]) => {
    for (const end of ends) {
      others[`POST ${REPO}/actions/runs/${end}`] = () => new Response(null, { status: 202 });
    }
  };

  beforeEach(async () => {
    await configure();
    answerExternal([]);
  });

  it('shows the jobs of its only workflow and the others that are running', async () => {
    const own = ci(1, 'in_progress');
    const deployment = { path: '.github/workflows/deploy-pro.yml' };
    const elsewhere = { head_sha: 'b'.repeat(40), head_branch: 'fix/towns' };
    answerRuns(
      [ci(4, 'in_progress', null, deployment), own],
      [
        own,
        ci(2, 'queued', null, elsewhere),
        ci(3, 'in_progress', null, { ...elsewhere, path: '.github/workflows/security.yml' }),
        ci(4, 'in_progress', null, { ...elsewhere, ...deployment }),
        ci(5, 'in_progress', null, { head_sha: 'c'.repeat(40), event: 'workflow_dispatch' }),
        ci(6, 'completed', 'success', { head_sha: 'd'.repeat(40) }),
      ],
    );
    others[`GET ${REPO}/actions/runs/1/jobs`] = { jobs: [job('Lint', 1), job('Tests', null)] };
    const { status, body } = await look();
    expect(status).toBe(200);
    expect(body.current).toMatchObject({
      id: git.heads.develop,
      title: 'Pagos con Bizum',
      branch: 'develop',
      status: 'running',
      finishedAt: null,
      isCuttable: true,
      jobs: [
        { name: 'Lint', status: 'succeeded' },
        { name: 'Tests', status: 'running' },
      ],
    });
    expect(body.others).toHaveLength(1);
    expect(body.others[0]).toMatchObject({
      id: elsewhere.head_sha,
      branch: 'fix/towns',
      status: 'running',
    });
  });

  it('shows the workflows when there are several, and the checks of others', async () => {
    answerRuns([
      ci(1, 'in_progress'),
      ci(2, 'completed', 'success', { name: 'Seguridad', path: '.github/workflows/security.yml' }),
    ]);
    answerExternal(
      [
        {
          ...job('SonarCloud', null),
          app: { slug: 'sonar' },
          details_url: 'https://sonarcloud.io/project',
        },
      ],
      [
        {
          context: 'Vercel',
          state: 'success',
          created_at: '2026-12-25T15:59:00Z',
          updated_at: '2026-12-25T16:01:00Z',
        },
      ],
    );
    others[`GET ${REPO}/actions/runs/1/jobs`] = { jobs: [job('Lint', 1), job('Tests', null)] };
    const { current } = (await look()).body;
    expect(current.jobs[0].jobs).toMatchObject([{ name: 'Lint' }, { name: 'Tests' }]);
    expect(current.jobs[2]).toMatchObject({ id: null, url: 'https://sonarcloud.io/project' });
    expect(current).toMatchObject({ status: 'running', startedAt: '2026-12-25T16:00:00Z' });
    expect(current.jobs.map(({ name, status }: CiJob) => [name, status])).toEqual([
      ['CI', 'running'],
      ['Seguridad', 'succeeded'],
      ['SonarCloud', 'running'],
      ['Vercel', 'succeeded'],
    ]);
  });

  it('cannot cut what is not in GitHub Actions, nor find what does not exist', async () => {
    answerExternal([{ ...job('SonarCloud', null), app: { slug: 'sonar' } }]);
    expect((await look()).body.current).toMatchObject({ status: 'running', isCuttable: false });
    expect((await change('cancel')).body.code).toBe('alreadyDone');
    answerExternal([]);
    expect((await look()).body).toEqual({ current: null, others: [] });
    expect((await ana.get(path('?commit=x'))).body.code).toBe('invalidRequest');
    const bea = await signIn(services, 'bea');
    expect((await bea.get(path(`?commit=${git.heads.develop}`))).status).toBe(404);
  });

  it('says what the next version waits for, until nothing is left without one', async () => {
    const required = async (from = 'projects/shop') => (await ana.get(`/${from}/ci`)).body;
    expect(await required()).toEqual([]);

    const deployment = { path: '.github/workflows/deploy-pro.yml' };
    answerRuns([ci(4, 'in_progress', null, deployment), ci(1, 'in_progress')]);
    const running = {
      componentId: 'api',
      repository: 'demo/api',
      commit: git.heads.develop,
      branch: 'develop',
      status: 'running',
      startedAt: '2026-12-25T16:00:00Z',
      finishedAt: null,
      failed: [],
    };
    expect(await required()).toEqual([running]);
    expect(await required('components/api')).toEqual([running]);

    answerRuns([ci(1, 'completed', 'failure')]);
    others[`GET ${REPO}/actions/runs/1/jobs`] = {
      jobs: [job('Lint', 1), job('Tests', 6, 'failure')],
    };
    expect(await required()).toMatchObject([{ status: 'failed', failed: ['Tests'] }]);
    answerExternal([{ ...job('SonarCloud', 2, 'failure'), app: { slug: 'sonar' } }]);
    expect(await required()).toMatchObject([{ failed: ['CI', 'SonarCloud'] }]);

    git.tags['v1.3.0'] = { commit: git.heads.develop ?? '' };
    expect(await required()).toEqual([]);
    answerExternal([]);
    answerRuns([ci(1, 'completed', 'success')]);
    expect(await required()).toMatchObject([
      { status: 'passed', finishedAt: '2026-12-25T16:08:00Z' },
    ]);
  });

  it('says which component GitHub does not answer about', async () => {
    others[`GET ${REPO}/actions/runs`] = () => new Response(null, { status: 503 });
    expect((await ana.get('/projects/shop/ci')).body).toEqual([
      { componentId: 'api', status: 'unknown' },
    ]);
    const bea = await signIn(services, 'bea');
    for (const path of ['/projects/shop', '/components/api']) {
      expect((await bea.get(`${path}/ci`)).status).toBe(404);
      expect((await bea.get(`${path}/activity`)).status).toBe(404);
    }
  });

  it('takes the usual time from the last ones in green of each workflow', async () => {
    const usual = () => ana.get(path(`/usual?commit=${git.heads.develop}`));
    const green = [ci(7, 'completed', 'success'), ci(8, 'completed', 'success')];
    answerRuns([ci(1, 'in_progress')]);
    others[`GET ${REPO}/actions/workflows/ci.yml/runs`] = { workflow_runs: green };
    others[`GET ${REPO}/actions/runs/7/jobs`] = { jobs: [job('Lint', 1), job('Tests', 6)] };
    others[`GET ${REPO}/actions/runs/8/jobs`] = { jobs: [job('Lint', 2), job('Tests', 7)] };
    expect((await usual()).body).toEqual({
      total: 420,
      jobs: { Lint: 120, Tests: 420 },
      steps: { Lint: {}, Tests: {} },
    });

    const security = { name: 'Seguridad', path: '.github/workflows/security.yml' };
    answerRuns([ci(1, 'in_progress'), ci(2, 'in_progress', null, security)]);
    others[`GET ${REPO}/actions/workflows/security.yml/runs`] = { workflow_runs: [] };
    expect((await usual()).body).toEqual({ total: 480, jobs: { CI: 480 }, steps: {} });
  });

  it('cuts and repeats every workflow of the commit, but never a deployment', async () => {
    const security = { path: '.github/workflows/security.yml' };
    const deployment = { path: '.github/workflows/deploy-pre.yml' };
    answerRuns([
      ci(1, 'in_progress'),
      ci(2, 'queued', null, security),
      ci(3, 'in_progress', null, deployment),
    ]);
    accept('1/cancel', '2/cancel', '1/rerun', '2/rerun', '2/rerun-failed-jobs');
    expect((await change('cancel')).status).toBe(202);
    expect(posted('/cancel')).toHaveLength(2);
    expect((await change('retry')).body.code).toBe('alreadyDone');
    const [recorded] = await services.database
      .select()
      .from(activity)
      .where(eq(activity.summary, 'CI de «Pagos con Bizum» cortada en Tienda · API'));
    expect(recorded).toBeDefined();

    answerRuns([
      ci(1, 'completed', 'success'),
      ci(2, 'completed', 'failure', security),
      ci(3, 'completed', 'failure', deployment),
    ]);
    expect((await change('retry', { scope: 'unfinished' })).status).toBe(202);
    expect(posted('2/rerun-failed-jobs')).toHaveLength(1);
    expect(posted('/rerun')).toHaveLength(0);
    expect((await change('retry')).status).toBe(202);
    expect(posted('1/rerun')).toHaveLength(1);
    expect(posted('2/rerun')).toHaveLength(1);
    expect((await change('cancel')).body.code).toBe('alreadyDone');
  });

  it('repeats only the job that was cut, but never one of a deployment', async () => {
    const deployment = { path: '.github/workflows/deploy-pre.yml' };
    const tests = job('Tests', 6, 'cancelled');
    answerRuns([ci(1, 'completed', 'cancelled'), ci(3, 'completed', 'failure', deployment)]);
    others[`GET ${REPO}/actions/runs/1/jobs`] = { jobs: [job('Lint', 1, 'success', 10), tests] };
    others[`GET ${REPO}/actions/jobs/11`] = tests;
    others[`GET ${REPO}/actions/jobs/12`] = { ...job('deploy', 2, 'failure', 12), run_id: 3 };
    others[`POST ${REPO}/actions/jobs/11/rerun`] = () => new Response(null, { status: 201 });
    expect((await look()).body.current.jobs).toMatchObject([
      { name: 'Lint', isRetryable: false },
      { id: '11', name: 'Tests', isCut: true, isRetryable: true },
    ]);
    expect((await change('jobs/11/retry')).status).toBe(202);
    expect(posted('jobs/11/rerun')).toHaveLength(1);
    expect((await change('jobs/12/retry')).body.code).toBe('notFound');
    answerRuns([ci(1, 'in_progress')]);
    expect((await change('jobs/11/retry')).body.code).toBe('alreadyDone');
  });

  it('leaves alone the deployments of other components of the repository', async () => {
    const { database, now } = services;
    const web = { userId: 'ana-id', projectId: 'shop', repository: 'demo/api', createdAt: now() };
    await database
      .insert(components)
      .values({ ...web, id: 'web', name: 'Web', target: 'server', connectionId: 'github' });
    await database.insert(environments).values({
      userId: 'ana-id',
      componentId: 'web',
      name: 'pro',
      branch: 'main',
      workflow: 'deploy-web.yml',
    });
    answerRuns([ci(1, 'in_progress', null, { path: '.github/workflows/deploy-web.yml' })]);
    expect((await change('cancel')).body.code).toBe('alreadyDone');
    expect(posted('/cancel')).toEqual([]);
  });

  it('waits again for the one that is repeated', async () => {
    answerRuns([ci(1, 'completed', 'cancelled')]);
    const version = await rehearse();
    expect(statuses(version.checks).ci).toBe('failed');
    answerRuns([ci(1, 'queued')]);
    expect(statuses((await advance(version.id)).body.checks).ci).toBe('running');
    answerRuns([ci(1, 'completed', 'success')]);
    expect(statuses((await advance(version.id)).body.checks).ci).toBe('passed');
  });
});

describe('the rehearsal', () => {
  beforeEach(() => configure());

  it('merges one branch at a time without touching any', async () => {
    const before = { ...git.heads };
    const { status, body: started } = await start();
    expect(status).toBe(201);
    expect(started.choices).toBeNull();
    expect(started).toMatchObject({ tag: 'v1.3.0', previousTag: 'v1.2.0', status: 'rehearsing' });
    expect(statuses(started.checks)).toEqual({
      package: 'passed',
      tag: 'passed',
      ci: 'passed',
      tagWorkflow: 'passed',
      changelog: 'passed',
    });
    const { body: first } = await advance(started.id);
    expect(first.merges.map(({ status: one }: { status: string }) => one)).toEqual([
      'merged',
      'waiting',
      'waiting',
    ]);

    await advance(started.id);
    const { body: done } = await advance(started.id);
    expect(done).toMatchObject({
      status: 'ready',
      canDeployPre: true,
      merges: [
        { from: 'develop', into: 'main', status: 'merged', changes: 3 },
        { from: 'main', into: 'develop', status: 'current' },
        { from: 'main', into: 'staging', status: 'merged' },
      ],
    });
    expect(git.heads).toEqual(before);
    expect(git.state.temporary).toHaveLength(1);
  });

  it('stops at a conflict and tells which files changed on both sides', async () => {
    git.state.conflicts = true;
    const version = await rehearse();
    expect(version).toMatchObject({
      status: 'conflict',
      merges: [{ status: 'merged' }, { status: 'current' }, { files: ['src/app.ts'] }],
    });
    expect(Object.keys(git.heads)).toEqual(['main', 'staging', 'develop']);
    expect((await create(version.id)).body.code).toBe('alreadyDone');
  });

  it('writes the number when it is not ready', async () => {
    git.files['package.json'] = manifest('1.2.0');
    expect((await start()).body.choices).toEqual({
      patch: '1.2.1',
      minor: '1.3.0',
      major: '2.0.0',
    });
    const version = await rehearse({ level: 'major' });
    expect(version).toMatchObject({ tag: 'v2.0.0', status: 'ready' });
    expect(statuses(version.checks).package).toBe('none');
    expect(version.merges[1]).toMatchObject({ into: 'develop', status: 'current' });
    expect(git.commits[version.commit]?.message).toBe('chore: Update to v2.0.0');
  });

  it('does not create a tag that no workflow follows', async () => {
    git.files['.github/workflows/deploy-pro.yml'] = 'on: workflow_dispatch\n';
    const version = await rehearse();
    expect(statuses(version.checks).tagWorkflow).toBe('failed');
    expect((await create(version.id)).body.code).toBe('checksFailed');
  });

  it('waits for the CI of the source branch', async () => {
    const CHECKS = `GET ${REPO}/commits/${git.heads.develop}/check-runs`;
    others[CHECKS] = checkRuns(null);
    const version = await rehearse();
    expect(statuses(version.checks).ci).toBe('running');
    expect((await create(version.id)).body.code).toBe('checksFailed');
    others[CHECKS] = checkRuns('success');
    expect(statuses((await advance(version.id)).body.checks).ci).toBe('passed');
  });

  it('forgets the previous one', async () => {
    await rehearse();
    const { id } = await rehearse();
    expect(await services.database.select({ id: versions.id }).from(versions)).toEqual([{ id }]);
  });
});

describe('the changelog of a version', () => {
  const CHANGELOG = 'CHANGELOG.md';
  const written = () =>
    calls
      .filter(({ method, url }) => method === 'POST' && url === `${REPO}/git/trees`)
      .flatMap(({ body }) => JSON.parse(body).tree)
      .find(({ path }: { path: string }) => path === CHANGELOG)?.content;
  const entry = '## [v1.3.0] - 2026-12-23\n### Funciones\n- Pagos con Bizum (#12)';

  beforeEach(async () => {
    const released = git.heads.main ?? '';
    const work = git.add('wip', [released]);
    git.heads.develop = git.add('Merge pull request #12 from ana/bizum', [released, work]);
    git.pullRequests['12'] = 'feat: pagos con Bizum';
    others[`GET ${REPO}/commits/${git.heads.develop}/check-runs`] = checkRuns('success');
    others[`GET ${REPO}/commits/${git.heads.develop}/status`] = { state: '', total_count: 0 };
    await configure();
  });

  it('goes in with the title of each pull request', async () => {
    const before = git.heads.develop;
    const version = await rehearse();
    expect(version).toMatchObject({
      notes: { features: [{ title: 'Pagos con Bizum', pullRequest: 12 }], fixes: [], others: [] },
      changelog: { path: CHANGELOG, text: entry },
    });
    expect(version.checks[1]).toEqual({ name: 'changelog', status: 'passed', blocking: false });
    expect(written()).toBe(`# Changelog\n\n${entry}\n`);
    expect(git.heads.develop).toBe(before);
    expect((await create(version.id)).status).toBe(202);
    const tagged = git.tags['v1.3.0']?.commit ?? '';
    expect(git.commits[tagged]).toMatchObject({ parents: [before] });
  });

  it('is not touched when it was turned off, although the changes are told', async () => {
    await configure({ changelog: false });
    const version = await rehearse();
    expect(statuses(version.checks)).not.toHaveProperty('changelog');
    expect(version).toMatchObject({ changelog: null, notes: { features: [{}] } });
    expect(written()).toBeUndefined();
  });

  it('has nothing to add without changes', async () => {
    git.heads.develop = git.heads.main;
    others[`GET ${REPO}/commits/${git.heads.main}/check-runs`] = checkRuns('success');
    others[`GET ${REPO}/commits/${git.heads.main}/status`] = { state: '', total_count: 0 };
    const version = await rehearse();
    expect(statuses(version.checks).changelog).toBe('none');
    expect(version.changelog).toBeNull();
  });

  it('stops the version while GitHub does not tell the changes', async () => {
    others[`GET ${REPO}/contents/${CHANGELOG}`] = () => new Response(null, { status: 503 });
    const version = await rehearse();
    expect(statuses(version.checks).changelog).toBe('unknown');
    expect((await create(version.id)).body.code).toBe('checksFailed');
    delete others[`GET ${REPO}/contents/${CHANGELOG}`];
    expect(statuses((await rehearse()).checks).changelog).toBe('passed');
  });
});

describe('a mobile app', () => {
  const GRADLE = 'android/app/build.gradle';
  const XCODE = 'ios/App/App.xcodeproj/project.pbxproj';
  const gradle = (code: number, name: string) =>
    `defaultConfig {\n  versionCode ${code}\n  versionName "${name}"\n}\n`;
  const xcode = (build: number, name: string) =>
    ['Debug', 'Release']
      .map(
        (one) =>
          `${one} = {\n  CURRENT_PROJECT_VERSION = ${build};\n  MARKETING_VERSION = ${name};\n};\n`,
      )
      .join('');
  const written = () =>
    calls
      .filter(({ method, url }) => method === 'POST' && url === `${REPO}/git/trees`)
      .map(({ body }) =>
        Object.fromEntries(
          JSON.parse(body).tree.map((file: { path: string; content: string }) => [
            file.path,
            file.content,
          ]),
        ),
      );

  beforeEach(async () => {
    await services.database
      .update(components)
      .set({ target: 'mobile' })
      .where(eq(components.id, 'api'));
    git.files[GRADLE] = gradle(6, '1.2.0');
    git.files[XCODE] = xcode(6, '1.2.0');
    git.files['ios/App/Pods/Pods.xcodeproj/project.pbxproj'] = xcode(1, '9.9.9');
    await configure({ source: 'main', align: [] });
    others[`GET ${REPO}/commits/${git.heads.main}/check-runs`] = checkRuns('success');
    others[`GET ${REPO}/commits/${git.heads.main}/status`] = { state: 'pending', total_count: 0 };
  });

  it('brings Android and iOS up to the number of package.json', async () => {
    const before = git.heads.main;
    const version = await rehearse();
    expect(version.checks[1]).toEqual({
      name: 'native',
      status: 'none',
      blocking: false,
      platforms: ['android', 'ios'],
    });
    expect(written()).toEqual([{ [GRADLE]: gradle(7, '1.3.0'), [XCODE]: xcode(7, '1.3.0') }]);
    expect(git.heads.main).toBe(before);

    expect((await create(version.id)).status).toBe(202);
    const tagged = git.tags['v1.3.0']?.commit ?? '';
    expect(git.heads.main).toBe(tagged);
    expect(git.commits[tagged]).toMatchObject({
      parents: [before],
      message: 'chore: Update to v1.3.0',
    });
  });

  it('brings up the flavor that was left behind', async () => {
    const flavors = (code: number, name: string) =>
      `${gradle(code, '1.3.0')}productFlavors {\n  pro {\n    versionCode ${code + 100}\n    versionName "${name}"\n  }\n}\n`;
    git.files[GRADLE] = flavors(6, '1.2.0');
    git.files[XCODE] = xcode(6, '1.3.0');
    await rehearse();
    expect(written()).toEqual([{ [GRADLE]: flavors(7, '1.3.0') }]);
  });

  it('writes every number at once when none is ready', async () => {
    git.files['package.json'] = manifest('1.2.0');
    await rehearse();
    expect(written()).toEqual([
      {
        'package.json': manifest('1.3.0'),
        [GRADLE]: gradle(7, '1.3.0'),
        [XCODE]: xcode(7, '1.3.0'),
      },
    ]);
  });

  it('only changes the project that is behind', async () => {
    git.files[GRADLE] = gradle(7, '1.3.0');
    const { checks } = await rehearse();
    expect(checks[1]).toMatchObject({ status: 'none', platforms: ['ios'] });
    expect(written()).toEqual([{ [XCODE]: xcode(7, '1.3.0') }]);
  });

  it('commits nothing when both are ready', async () => {
    git.files[GRADLE] = gradle(7, '1.3.0');
    git.files[XCODE] = xcode(7, '1.3.0');
    const { checks, commit } = await rehearse();
    expect(checks[1]).toMatchObject({ status: 'passed', platforms: ['android', 'ios'] });
    expect(written()).toEqual([]);
    expect(commit).toBe(git.heads.main);
  });
});

describe('the creation', () => {
  beforeEach(() => configure());

  it('asks to confirm PRO', async () => {
    const { id } = await rehearse();
    expect((await create(id, { confirmation: 'no' })).status).toBe(400);
    expect(git.tags['v1.3.0']).toBeUndefined();
  });

  it('aligns the branches and creates the tag at once, without deploying PRE', async () => {
    const { id } = await rehearse();
    const { develop } = git.heads;
    const { status, body } = await create(id);
    expect(status).toBe(202);
    expect(body).toMatchObject({ status: 'created', operation: { status: 'running' } });
    const tagged = git.tags['v1.3.0']?.commit ?? '';
    expect(git.commits[tagged]?.parents).toEqual([develop]);
    expect(git.heads).toMatchObject({ main: tagged, develop: tagged });
    expect(git.commits[git.heads.staging ?? '']?.message).toBe(
      'Alineado staging con la versión v1.3.0 [skip ci]',
    );
    expect((await create(id)).body.code).toBe('alreadyDone');
  });

  it('never deploys an aligned branch that no environment follows', async () => {
    await services.database.delete(environments).where(eq(environments.name, 'pre'));
    const { id } = await rehearse();
    await create(id);
    expect(git.commits[git.heads.staging ?? '']?.message).toBe(
      'Alineado staging con la versión v1.3.0 [skip ci]',
    );
  });

  it('deploys PRE too when asked', async () => {
    const { id } = await rehearse();
    const rehearsed = git.heads.staging ?? '';
    await create(id, { deployPre: true });
    const { message, parents } = git.commits[git.heads.staging ?? ''] ?? {};
    expect(message).toBe('Alineado staging con la versión v1.3.0');
    expect(parents).toEqual([rehearsed, git.heads.main]);
  });

  it('follows PRE and PRO at once, each with its own run', async () => {
    const { id } = await rehearse();
    const PRE = `GET ${REPO}/actions/workflows/deploy-pre.yml/runs`;
    const PRO = `GET ${REPO}/actions/workflows/deploy-pro.yml/runs`;
    others[PRE] = { workflow_runs: [] };
    others[PRO] = { workflow_runs: [] };
    const { body } = await create(id, { deployPre: true });
    expect(body.operation).toMatchObject({ environment: 'pro', version: 'v1.3.0' });

    const pre = run({ id: 91, head_sha: git.heads.staging, head_branch: 'staging' });
    const pro = run({ head_sha: git.heads.main });
    const earlier = run({ id: 89, head_sha: 'other', head_branch: 'staging' });
    const jobs = (status: string) => ({
      jobs: [{ id: 5, name: 'Desplegar', status, conclusion: null }],
    });
    others[PRE] = { workflow_runs: [pre, earlier] };
    others[PRO] = { workflow_runs: [pro] };
    others[`GET ${REPO}/actions/runs/91`] = { ...pre, status: 'pending' };
    others[`GET ${REPO}/actions/runs/91/jobs`] = { jobs: [] };
    others[`GET ${REPO}/actions/runs/90`] = pro;
    others[`GET ${REPO}/actions/runs/90/jobs`] = jobs('in_progress');
    const activity = async () => {
      clock.now = new Date(clock.now.getTime() + 3_000);
      return (await ana.get('/components/api/activity')).body;
    };
    expect(await activity()).toMatchObject([
      { environment: 'pro', version: 'v1.3.0', queued: false, commit: git.heads.main },
      { environment: 'pre', version: 'v1.3.0', queued: true, commit: git.heads.staging },
    ]);

    const { body: listed } = await ana.get('/components/api/operations');
    expect(listed.operations).toMatchObject([{ version: 'v1.3.0' }, { version: 'v1.3.0' }]);
    const following = listed.operations.find((one: { environment: string }) => {
      return one.environment === 'pre';
    });
    expect((await ana.get(`/operations/${following.id}`)).body).toMatchObject({
      environment: 'pre',
      version: 'v1.3.0',
      commit: git.heads.staging,
    });

    others[`GET ${REPO}/actions/runs/91/jobs`] = jobs('in_progress');
    expect(await activity()).toMatchObject([{ queued: false }, { queued: false }]);

    await services.database
      .update(environments)
      .set({ requiresApproval: true })
      .where(eq(environments.name, 'pro'));
    others[`GET ${REPO}/actions/runs/91`] = { ...pre, status: 'completed', conclusion: 'success' };
    expect(await activity()).toMatchObject([{ environment: 'pro', status: 'running' }]);
    const followed = await services.database.select().from(operations);
    expect(followed.map(({ environment, status }) => [environment, status]).toSorted()).toEqual([
      ['pre', 'succeeded'],
      ['pro', 'running'],
    ]);
  });

  it('follows only PRO when PRE was not asked for', async () => {
    const { id } = await rehearse();
    await create(id);
    const followed = await services.database.select().from(operations);
    expect(followed.map(({ environment }) => environment)).toEqual(['pro']);
  });

  it('changes nothing when a branch has moved since the rehearsal', async () => {
    const { id } = await rehearse();
    git.heads.develop = git.add('Otro cambio', [git.heads.develop ?? '']);
    const before = { ...git.heads };
    const { body } = await create(id);
    expect(body).toMatchObject({
      status: 'refused',
      refusal: { reason: 'moved', branch: 'develop' },
      operation: null,
    });
    expect(git.heads).toEqual(before);
    expect(await services.database.select().from(operations)).toEqual([]);
  });

  it('changes nothing when GitHub refuses it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { id } = await rehearse();
    git.state.isProtected = true;
    const { body } = await create(id);
    expect(body).toMatchObject({ status: 'refused', refusal: { reason: 'protected' } });
    expect(git.tags['v1.3.0']).toBeUndefined();
    const recorded = await services.database.select().from(activity);
    expect(recorded.at(-1)).toMatchObject({
      action: 'deployment',
      summary: 'Crear Tienda · API v1.3.0',
      status: 'failed',
    });
  });

  it('waits for a deployment to PRO that is still running', async () => {
    const { id } = await rehearse();
    await create(id);
    await services.database.update(versions).set({ status: 'ready' }).where(eq(versions.id, id));
    expect((await create(id)).body.code).toBe('deploymentInProgress');
  });
});

describe('the deployment that the tag starts', () => {
  const step = (conclusion: string | null) => ({
    name: 'Desplegar',
    status: conclusion ? 'completed' : 'in_progress',
    conclusion,
    started_at: '2026-12-25T16:00:00Z',
    completed_at: conclusion ? '2026-12-25T16:01:00Z' : null,
  });
  const jobs = (conclusion: string | null) => ({
    jobs: [{ ...step(conclusion), id: 5, steps: [step(conclusion)] }],
  });
  const answerRun = (conclusion: string | null) => {
    const found = run({
      head_sha: git.heads.main,
      status: conclusion ? 'completed' : 'in_progress',
      conclusion,
    });
    others[`GET ${REPO}/actions/workflows/deploy-pro.yml/runs`] = {
      workflow_runs: [run({ id: 80, head_sha: 'other', head_branch: 'v1.2.0' }), found],
    };
    others[`GET ${REPO}/actions/runs/90`] = found;
    others[`GET ${REPO}/actions/runs/90/jobs`] = jobs(conclusion);
  };
  const follow = async (id: string, seconds = 3) => {
    clock.now = new Date(clock.now.getTime() + seconds * 1_000);
    return (await ana.get(`/versions/${id}`)).body.operation;
  };

  beforeEach(async () => {
    await configure();
    others[`GET ${REPO}/actions/workflows/deploy-pro.yml/runs`] = { workflow_runs: [] };
  });

  it('is found and followed until PRO has the version', async () => {
    const { id } = await rehearse();
    await create(id);
    expect(await follow(id)).toMatchObject({ status: 'running', stages: [] });
    answerRun(null);
    expect((await follow(id)).stages).toHaveLength(1);
    answerRun('success');
    expect(await follow(id)).toMatchObject({ status: 'succeeded' });
    const { body } = await ana.get('/components/api');
    const pro = body.environments.find(({ name }: { name: string }) => name === 'pro');
    expect(pro.deployed).toMatchObject({ version: 'v1.3.0', commit: git.heads.main });
  });

  it('fails when no workflow starts', async () => {
    const { id } = await rehearse();
    await create(id);
    expect(await follow(id, 600)).toMatchObject({ status: 'failed' });
  });

  it('can be repeated without creating the version again', async () => {
    const { id } = await rehearse();
    await create(id);
    answerRun('failure');
    others[`POST ${REPO}/actions/runs/90/rerun-failed-jobs`] = {};
    const failed = await follow(id);
    expect(failed).toMatchObject({ status: 'failed' });
    expect(
      (await ana.post(`/operations/${failed.id}/retry`, { confirmation: 'PRO' })).status,
    ).toBeLessThan(300);
    expect(calls.filter(({ url }) => url.endsWith('rerun-failed-jobs'))).toHaveLength(1);
  });
});
