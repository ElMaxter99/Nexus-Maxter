import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { saveConnection } from '../src/connections/connections';
import {
  activity,
  components,
  environments,
  integrations,
  operations,
  projects,
  versions,
} from '../src/db/schema';
import type { VersionCheck } from '../src/domain/version-plan';
import type { Services } from '../src/services';
import { gitRepository } from './git-repository';
import { answerCalls, type Call, pem, type Reply } from './network';
import { type Browser, createTestServices, signIn } from './support';

const REPO = 'https://api.github.com/repos/demo/api';
const settings = {
  source: 'develop',
  target: 'main',
  align: ['develop', 'staging'],
  manifest: 'package.json',
  workflow: 'deploy-pro.yml',
};

let services: Services;
let clock: { now: Date };
let ana: Browser;
let calls: Call[];
let others: Record<string, Reply>;
let git: ReturnType<typeof gitRepository>;

const manifest = (version: string) => `${JSON.stringify({ name: 'api', version }, null, 2)}\n`;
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
const checkRuns = (...conclusions: (string | null)[]) => ({
  check_runs: conclusions.map((conclusion, id) => ({
    id,
    name: `check ${id}`,
    status: conclusion ? 'completed' : 'in_progress',
    conclusion,
    app: { slug: 'demo' },
  })),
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
  const { database, cipher } = services;
  const privateKey = (await pem('pkcs8')).text;
  const app = { appId: '1', slug: 'nexus', clientId: 'x', clientSecret: 'x', privateKey };
  await database.insert(integrations).values({
    provider: 'github',
    encryptedConfiguration: await cipher.encrypt(JSON.stringify(app), { use: 'githubIntegration' }),
    updatedAt: clock.now,
  });
  await saveConnection(services, 'ana-id', 'github', 'demo', {
    installations: [{ id: 1, account: 'demo', kind: 'personal' }],
  });
  const userId = 'ana-id';
  await database
    .insert(projects)
    .values({ userId, id: 'shop', name: 'Tienda', createdAt: clock.now });
  await database.insert(components).values({
    userId,
    id: 'api',
    projectId: 'shop',
    name: 'API',
    repository: 'demo/api',
    target: 'server',
    connectionId: 'github',
    createdAt: clock.now,
  });
  await database.insert(environments).values([
    { userId, componentId: 'api', name: 'pre', branch: 'staging', workflow: 'deploy-pre.yml' },
    { userId, componentId: 'api', name: 'pro', branch: 'main', workflow: 'deploy-pro.yml' },
  ]);

  git = gitRepository('demo/api', {
    files: {
      'package.json': manifest('1.3.0'),
      '.github/workflows/deploy-pro.yml': 'on:\n  push:\n    tags: ["v*"]\n',
      '.github/workflows/ci.yml': 'on: pull_request\n',
    },
  });
  const root = git.add('Primera', []);
  const released = git.add('Versión 1.2.0', [root]);
  git.tags['v1.2.0'] = { commit: released, message: '' };
  git.heads.main = released;
  git.heads.staging = git.add('Alineado staging', [root, released]);
  git.heads.develop = git.add('Pagos con Bizum', [git.add('Buscar por zona', [released])]);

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

  it('is told in the project once its versions are configured', async () => {
    expect((await ana.get('/projects/shop/versions')).body).toEqual({});
    await configure();
    expect((await ana.get('/projects/shop/versions')).body).toEqual({ api: 'v1.3.0' });
    const bea = await signIn(services, 'bea');
    expect((await bea.get('/projects/shop/versions')).status).toBe(404);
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
        { from: 'develop', into: 'main', status: 'merged', changes: 2 },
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
    expect(git.heads).toMatchObject({ main: develop, develop });
    expect(git.tags['v1.3.0']).toMatchObject({ commit: develop, message: 'Version 1.3.0' });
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
