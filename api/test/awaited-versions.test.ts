import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { activity, operations } from '../src/db/schema';
import type { Services } from '../src/services';
import { runAwaitedVersions } from '../src/versions/awaited';
import type { gitRepository } from './git-repository';
import { answerCalls, type Call, type Reply } from './network';
import {
  type Browser,
  captureResend,
  configureMail,
  createTestServices,
  type Mail,
  signIn,
} from './support';
import { checkRuns, manifest, REPO, seedVersionedApi, settings } from './versioned-api';

const AWAITED = '/components/api/version/awaited';

let services: Services;
let clock: { now: Date };
let ana: Browser;
let git: ReturnType<typeof gitRepository>;
let ci: string | null;
let outbox: Mail[];
let id: string;

const start = async (body: object = {}) =>
  (await ana.post('/components/api/version/rehearsals', body)).body;
const wait = (body: object = {}) =>
  ana.post(`/versions/${id}/await`, { confirmation: 'PRO', ...body });
const read = async () => (await ana.get(AWAITED)).body;

async function rehearse(body: object = {}) {
  let version = await start(body);
  while (version.status === 'rehearsing') {
    ({ body: version } = await ana.post(`/versions/${version.id}/advance`, {}));
  }
  return version;
}

const pass = () => {
  clock.now = new Date(clock.now.getTime() + 60_000);
  return runAwaitedVersions(services);
};

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  ({ services, clock } = await createTestServices(await createTestDatabase()));
  await configureMail(services);
  ana = await signIn(services, 'ana');
  git = await seedVersionedApi(services);
  ci = null;
  outbox = [];
  const others: Record<string, Reply> = {
    'POST https://api.github.com/app/installations/1/access_tokens': { token: 'ghs_demo' },
    [`GET ${REPO}/actions/runs`]: { workflow_runs: [] },
    [`GET ${REPO}/commits/${git.heads.develop}/check-runs`]: () => checkRuns(ci),
    [`GET ${REPO}/commits/${git.heads.develop}/status`]: { state: 'pending', total_count: 0 },
    [`GET ${REPO}/branches/develop`]: () => ({ commit: { sha: git.heads.develop } }),
    'POST https://api.resend.com/emails': ({ body }: Call) =>
      captureResend(outbox)(undefined, { body }),
  };
  answerCalls([], git.replies(others));
  await ana.put('/components/api/version/settings', settings);
  ({ id } = await rehearse());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a version that waits for its CI', () => {
  beforeEach(async () => {
    expect((await wait()).status).toBe(202);
  });

  it('is created once it passes', async () => {
    await pass();
    expect(git.tags['v1.3.0']).toBeUndefined();
    ci = 'success';
    await pass();
    expect(git.tags['v1.3.0']).toBeDefined();
    expect(await read()).toMatchObject({ versionId: id, status: 'created' });
    const [operation] = await services.database.select().from(operations);
    expect(operation).toMatchObject({ version: 'v1.3.0', trigger: 'manual', environment: 'pro' });
    const recorded = await services.database.select().from(activity);
    expect(recorded.map(({ summary }) => summary)).toContain(
      'Tienda · API v1.3.0 programada al pasar la CI',
    );
    expect(recorded.at(-1)?.device).toBeTruthy();
    expect(outbox).toHaveLength(0);
  });

  it('is still there when the page is opened again', async () => {
    expect(await start({ level: 'major' })).toMatchObject({ id, tag: 'v1.3.0', status: 'ready' });
    ci = 'success';
    await pass();
    expect(git.tags['v1.3.0']).toBeDefined();
  });

  it('is listed until it is created', async () => {
    expect((await ana.get('/versions/awaited')).body).toMatchObject([
      { componentId: 'api', component: 'Tienda · API', tag: 'v1.3.0', deploys: true },
    ]);
    const berta = await signIn(services, 'berta');
    expect((await berta.get('/versions/awaited')).body).toEqual([]);
    ci = 'success';
    await pass();
    expect((await ana.get('/versions/awaited')).body).toEqual([]);
  });

  it('is not created when the CI fails, and tells it once', async () => {
    ci = 'failure';
    await pass();
    ci = 'success';
    await pass();
    expect(await read()).toMatchObject({ status: 'failed', reason: 'ciFailed', tag: 'v1.3.0' });
    expect(git.tags['v1.3.0']).toBeUndefined();
    expect(outbox.map(({ subject }) => subject)).toEqual([
      'No se ha creado v1.3.0 de Tienda · API',
    ]);
    expect((await start()).id).not.toBe(id);
    expect(await read()).toMatchObject({ status: 'failed' });
  });

  it('is not created when the branch moves', async () => {
    git.heads.develop = git.add('Otro cambio', [git.heads.develop ?? '']);
    await pass();
    expect(await read()).toMatchObject({ status: 'failed', reason: 'moved' });
  });

  it('is not created when another branch moves', async () => {
    git.heads.staging = git.add('Otro cambio', [git.heads.staging ?? '']);
    ci = 'success';
    await pass();
    expect(await read()).toMatchObject({ status: 'failed', reason: 'moved' });
    expect(git.tags['v1.3.0']).toBeUndefined();
  });

  it('can be called off', async () => {
    expect((await ana.delete(AWAITED)).status).toBe(204);
    ci = 'success';
    await pass();
    expect(git.tags['v1.3.0']).toBeUndefined();
    expect(await read()).toBeNull();
  });

  it('is forgotten when it is created by hand', async () => {
    ci = 'success';
    await ana.post(`/versions/${id}/advance`, {});
    await ana.post(`/versions/${id}/create`, { confirmation: 'PRO' });
    expect(await read()).toBeNull();
  });
});

describe('waiting for the CI of a version', () => {
  it('asks to confirm PRO', async () => {
    expect((await wait({ confirmation: 'no' })).status).toBe(400);
    expect(await read()).toBeNull();
  });

  it('makes no sense when it has already failed', async () => {
    ci = 'failure';
    await ana.post(`/versions/${id}/advance`, {});
    expect((await wait()).body.code).toBe('checksFailed');
  });

  it('keeps the numbers there were to choose from', async () => {
    git.files['package.json'] = manifest('1.2.0');
    const { choices, ...version } = await start({ level: 'patch' });
    id = version.id;
    while ((await ana.post(`/versions/${id}/advance`, {})).body.status === 'rehearsing');
    await wait();
    expect(await start()).toMatchObject({ id, tag: 'v1.2.1', choices });
  });

  it('deploys PRE too when asked', async () => {
    await wait({ deployPre: true });
    ci = 'success';
    await pass();
    expect(git.commits[git.heads.staging ?? '']?.message).toBe(
      'Alineado staging con la versión v1.3.0',
    );
  });

  it('belongs to its owner', async () => {
    const berta = await signIn(services, 'berta');
    expect((await berta.post(`/versions/${id}/await`, { confirmation: 'PRO' })).status).toBe(404);
    await wait();
    expect((await berta.get(AWAITED)).body).toBeNull();
    expect((await berta.delete(AWAITED)).status).toBe(404);
  });
});
