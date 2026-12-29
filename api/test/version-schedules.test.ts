import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { describeSuccess } from '../src/alerts/describe';
import { sendAlert } from '../src/alerts/outbox';
import { openSession } from '../src/auth/sessions';
import { deployments, environments, operations, scheduleRuns, schedules } from '../src/db/schema';
import type { DeploymentFacts } from '../src/domain/rules';
import { getTask } from '../src/operations/operations';
import { purgeRuns } from '../src/schedules/history';
import type { DeploymentGateway } from '../src/schedules/runner';
import { runDueSchedules } from '../src/schedules/runner';
import { deployRunNow, repeatRun } from '../src/schedules/runs';
import type { Services } from '../src/services';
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

const userId = 'ana-id';
/** A Monday, at eight in Madrid. */
const EIGHT = '2026-12-28T07:00:00Z';
const EIGHT_ISO = '2026-12-28T07:00:00.000Z';
const request = {
  componentId: 'api',
  environment: 'pro',
  action: 'both',
  level: 'recommended',
  date: '2026-12-28',
  time: '08:00',
  deployTime: '09:00' as string | null,
  repeat: 'weekly',
  requireCi: false,
  requirePre: false,
  requireIdle: true,
  requireApproval: false,
  confirmation: 'PRO',
};

let services: Services;
let clock: { now: Date };
let ana: Browser;
let git: Awaited<ReturnType<typeof seedVersionedApi>>;
let others: Record<string, Reply>;
let facts: DeploymentFacts;
let launched: { environment: string; ref: string }[];
let gateway: DeploymentGateway;
let interrupt: (() => Promise<unknown>) | undefined;

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  ({ services, clock } = await createTestServices(await createTestDatabase()));
  ana = await signIn(services, 'ana');
  git = await seedVersionedApi(services);
  others = {
    'POST https://api.github.com/app/installations/1/access_tokens': { token: 'ghs_demo' },
    [`GET ${REPO}/actions/runs`]: { workflow_runs: [] },
    [`GET ${REPO}/commits/${git.heads.develop}/check-runs`]: checkRuns('success'),
    [`GET ${REPO}/commits/${git.heads.develop}/status`]: { state: 'pending', total_count: 0 },
  };
  const calls: Call[] = [];
  answerCalls(calls, git.replies(others));
  git.files['.github/workflows/deploy-pro.yml'] = 'on: workflow_dispatch\n';
  await services.database
    .update(environments)
    .set({ deployedVersion: 'v1.2.0', deployedCommit: git.heads.main ?? '' })
    .where(eq(environments.name, 'pro'));
  await configure({ workflow: 'none' });

  facts = {
    ci: 'passed',
    workedInPre: true,
    inProgress: false,
    version: 'available',
    serverOffline: false,
    retired: false,
  };
  launched = [];
  interrupt = undefined;
  gateway = {
    async findStarted(_, __, key) {
      const [found] = await services.database
        .select({ id: operations.id })
        .from(operations)
        .where(eq(operations.idempotencyKey, key));
      return found?.id ?? null;
    },
    async start(_, { environment, ref, expectedCommit, idempotencyKey, requiresApproval }, judge) {
      await interrupt?.();
      const verdict = await judge(facts);
      if (verdict.kind !== 'allowed') return verdict;
      const id = `${environment}-${launched.push({ environment, ref })}`;
      await addOperation(id, {
        environment,
        commit: expectedCommit ?? '',
        version: ref,
        trigger: 'schedule',
        idempotencyKey,
        status: requiresApproval ? 'waiting' : 'running',
      });
      return { kind: 'started', deploymentId: id };
    },
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const configure = (changes: object = {}) =>
  ana.put('/components/api/version/settings', { ...settings, ...changes });

const deploysWithTag = () => {
  git.files['.github/workflows/deploy-pro.yml'] = 'on:\n  push:\n    tags: ["v*"]\n';
  return configure();
};

const addOperation = (id: string, values: Partial<typeof operations.$inferInsert>) =>
  services.database.insert(operations).values({
    userId,
    id,
    componentId: 'api',
    environment: 'pro',
    kind: 'deploy',
    method: 'workflow',
    trigger: 'manual',
    commit: 'c1',
    title: 'Cambio',
    replacedCommit: git.tags['v1.2.0']?.commit ?? null,
    replacedVersion: 'v1.2.0',
    status: 'running',
    stages: [],
    createdAt: clock.now,
    ...values,
  });

const end = (id: string, status: 'succeeded' | 'failed') =>
  services.database
    .update(operations)
    .set({ status, finishedAt: clock.now, checkedAt: clock.now })
    .where(eq(operations.id, id));

const program = async (changes: object = {}) => {
  const { status, body } = await ana.post('/schedules', { ...request, ...changes });
  expect(status).toBe(201);
  return body.id as string;
};

const read = async (id: string) => (await ana.get(`/schedules/${id}`)).body;

const tick = () => runDueSchedules(services, gateway);

/** What the clock of the server does on its own, minute by minute. */
async function runFrom(moment: string, minutes: number) {
  for (let minute = 0; minute < minutes; minute++) {
    clock.now = new Date(Date.parse(moment) + minute * 60_000);
    await tick();
  }
}

/** Identity checks do not last as long as these days do. */
async function signInAgain() {
  ana = ana.copy();
  const { token } = await openSession(services, userId, 'active', 'password', {
    device: 'Mac',
    place: null,
  });
  ana.useToken(token);
}

describe('a version that is created and deployed apart', () => {
  it('is created at its time and deployed at the other', async () => {
    const id = await program();
    expect(await read(id)).toMatchObject({ action: 'both', release: null, run: null });
    await runFrom(EIGHT, 5);
    expect(git.tags['v1.3.0']?.commit).toBe(git.heads.main);
    expect(launched).toEqual([]);
    await signInAgain();
    expect(await read(id)).toMatchObject({
      nextRunAt: '2027-01-04T07:00:00.000Z',
      run: {
        state: 'waiting',
        tag: 'v1.3.0',
        previousTag: 'v1.2.0',
        deployAt: '2026-12-28T08:00:00.000Z',
        reason: null,
        staging: null,
      },
    });
    await runFrom('2026-12-28T07:59:00Z', 3);
    expect(launched).toEqual([{ environment: 'pro', ref: 'v1.3.0' }]);
    expect((await read(id)).run.state).toBe('deploying');
    await end('pro-1', 'succeeded');
    expect((await read(id)).run.state).toBe('deployed');
  });

  it('goes through PRE first', async () => {
    const id = await program({ requirePre: true });
    await runFrom(EIGHT, 6);
    expect(launched).toEqual([{ environment: 'pre', ref: 'v1.3.0' }]);
    expect((await read(id)).run.state).toBe('staging');
    await end('pre-1', 'succeeded');
    await runFrom('2026-12-28T07:10:00Z', 2);
    expect((await read(id)).run).toMatchObject({
      state: 'waiting',
      staging: { status: 'succeeded' },
    });
    await runFrom('2026-12-28T08:00:00Z', 1);
    expect(launched).toHaveLength(2);
  });

  it('never reaches PRO when PRE fails, and can be tried again', async () => {
    const id = await program({ requirePre: true });
    await runFrom(EIGHT, 6);
    await end('pre-1', 'failed');
    await runFrom('2026-12-28T07:10:00Z', 60);
    expect(launched).toHaveLength(1);
    await signInAgain();
    const { run } = await read(id);
    expect(run).toMatchObject({ state: 'failed', reason: 'preFailed' });
    expect((await ana.post(`/schedules/${id}/runs/${run.id}/deploy`)).status).toBe(409);
    const [schedule] = await services.database.select().from(schedules);
    if (schedule) await repeatRun(services, gateway, schedule, run.id);
    expect(launched.map(({ environment }) => environment)).toEqual(['pre', 'pre']);
  });

  it('is not deployed when it is skipped or its schedule is paused', async () => {
    const id = await program();
    await runFrom(EIGHT, 5);
    await signInAgain();
    const path = `/schedules/${id}`;
    await ana.post(`${path}/pause`);
    await runFrom('2026-12-28T08:00:00Z', 2);
    expect(launched).toEqual([]);
    await ana.post(`${path}/resume`);
    const { run } = await read(id);
    const skipped = await ana.post(`${path}/runs/${run.id}/skip`);
    expect(skipped.body.run.state).toBe('skipped');
    expect((await ana.post(`${path}/runs/${run.id}/skip`)).status).toBe(409);
    await tick();
    expect(launched).toEqual([]);
  });

  it.each([
    ['skipped', 'skipped', (path: string, run: string) => ana.post(`${path}/runs/${run}/skip`)],
    [
      'moved',
      'waiting',
      (path: string) => ana.put(path, { ...request, deployTime: '10:00', confirmation: 'PRO' }),
    ],
  ])('is not deployed when it is %s at the last moment', async (_, state, decide) => {
    const id = await program();
    await runFrom(EIGHT, 5);
    await signInAgain();
    const { run } = await read(id);
    interrupt = async () => {
      interrupt = undefined;
      expect((await decide(`/schedules/${id}`, run.id)).status).toBe(200);
    };
    await runFrom('2026-12-28T08:00:00Z', 3);
    expect(launched).toEqual([]);
    expect((await read(id)).run).toMatchObject({ state, reason: null });
  });

  it('keeps up with the new time of its schedule', async () => {
    const id = await program();
    await runFrom(EIGHT, 5);
    await signInAgain();
    await ana.put(`/schedules/${id}`, { ...request, date: '2027-01-04', deployTime: '10:00' });
    await runFrom('2026-12-28T08:00:00Z', 2);
    expect(launched).toEqual([]);
    await runFrom('2026-12-28T09:00:00Z', 1);
    expect(launched).toHaveLength(1);
  });

  describe('when somebody left a version without deploying', () => {
    let version: string;

    beforeEach(async () => {
      git.files['package.json'] = manifest('1.2.1');
      git.heads.develop = git.add('fix: Corrige la hora', [git.heads.main ?? '']);
      git.heads.main = git.heads.develop;
      version = git.heads.develop;
      git.tags['v1.2.1'] = { commit: version };
      others[`GET ${REPO}/commits/tags%2Fv1.2.1`] = {
        sha: version,
        commit: { message: 'Versión 1.2.1' },
        parents: [],
      };
    });

    it('is deployed at its time, with nothing new to create', async () => {
      const id = await program();
      await runFrom(EIGHT, 5);
      expect((await read(id)).run).toMatchObject({
        state: 'waiting',
        tag: 'v1.2.1',
        deployAt: '2026-12-28T08:00:00.000Z',
      });
      await runFrom('2026-12-28T08:00:00Z', 1);
      expect(launched).toEqual([{ environment: 'pro', ref: 'v1.2.1' }]);
    });

    it.each([
      ['at its time', '09:00', '2026-12-28T08:00:00Z'],
      ['at the new time of its schedule', '10:00', '2026-12-28T09:00:00Z'],
    ])('is deployed %s when it is created after the time to create', async (_, deployTime, at) => {
      const tag = git.tags['v1.2.1'];
      delete git.tags['v1.2.1'];
      git.files['package.json'] = manifest('1.2.0');
      const before = git.tags['v1.2.0'];
      git.tags['v1.2.0'] = { commit: version };
      const id = await program();
      await runFrom(EIGHT, 5);
      expect((await read(id)).run).toMatchObject({ state: 'looking', unfinished: true });
      await signInAgain();
      expect((await ana.put(`/schedules/${id}`, { ...request, deployTime })).status).toBe(200);
      if (tag) git.tags['v1.2.1'] = tag;
      if (before) git.tags['v1.2.0'] = before;
      await runFrom(new Date(Date.parse(at) - 120_000).toISOString(), 2);
      expect(launched).toEqual([]);
      await runFrom(at, 3);
      expect(launched).toEqual([{ environment: 'pro', ref: 'v1.2.1' }]);
    });

    it('can be called off before it is created', async () => {
      git.files['package.json'] = manifest('1.2.0');
      const tag = git.tags['v1.2.1'];
      delete git.tags['v1.2.1'];
      git.tags['v1.2.0'] = { commit: version };
      const id = await program({ repeat: 'once' });
      await runFrom(EIGHT, 5);
      await signInAgain();
      const list = async () => (await ana.get('/schedules')).body;
      expect(await list()).toMatchObject([{ status: 'done', run: { state: 'looking' } }]);
      const path = `/schedules/${id}/runs/${(await read(id)).run.id}`;
      expect((await ana.post(`${path}/deploy`)).status).toBe(409);
      expect((await ana.post(`${path}/skip`)).status).toBe(200);
      expect(await list()).toEqual([]);
      if (tag) git.tags['v1.2.1'] = tag;
      await runFrom('2026-12-28T08:00:00Z', 3);
      expect(launched).toEqual([]);
    });

    it('is left alone once it has been tried or skipped', async () => {
      const id = await program({ repeat: 'daily' });
      await runFrom(EIGHT, 5);
      await ana.post(`/schedules/${id}/runs/${(await read(id)).run.id}/skip`);
      await runFrom('2026-12-29T07:00:00Z', 5);
      await runFrom('2026-12-29T08:00:00Z', 1);
      expect((await read(id)).run).toMatchObject({ state: 'unchanged' });
      await services.database.update(scheduleRuns).set({ status: 'failed' });
      await addOperation('failed', { commit: version, version: 'v1.2.1', status: 'failed' });
      await runFrom('2026-12-30T07:00:00Z', 5);
      await runFrom('2026-12-30T08:00:00Z', 1);
      expect((await read(id)).run).toMatchObject({ state: 'unchanged' });
      expect(launched).toEqual([]);
    });
  });

  describe('with PRO closed at night', () => {
    const night = { kind: 'noProInHours', enabled: true, closesAt: '20:00', opensAt: '08:00' };
    const NINE_PM = '2026-12-28T20:00:00.000Z';
    const TOMORROW = '2026-12-29T07:00:00.000Z';
    let rule: string;
    let id: string;

    beforeEach(async () => {
      rule = (await ana.post('/rules', { ...night, componentIds: ['api'] })).body.id;
      id = await program({ deployTime: '21:00' });
      await runFrom(EIGHT, 5);
    });

    it('is deployed the next morning', async () => {
      const moved = { deployAt: TOMORROW, movedFrom: NINE_PM, movedBy: 'hours' };
      expect((await read(id)).run).toMatchObject({ state: 'waiting', ...moved });
      await runFrom(NINE_PM, 5);
      expect(launched).toEqual([]);
      await runFrom(TOMORROW, 1);
      expect(launched).toEqual([{ environment: 'pro', ref: 'v1.3.0' }]);
    });

    it('goes back to its time without the rule', async () => {
      await ana.delete(`/rules/${rule}`);
      expect((await read(id)).run).toMatchObject({ deployAt: NINE_PM, movedBy: null });
      await runFrom(NINE_PM, 1);
      expect(launched).toHaveLength(1);
    });

    it('can still be deployed by hand', async () => {
      clock.now = new Date(NINE_PM);
      await signInAgain();
      const [schedule] = await services.database.select().from(schedules);
      if (schedule) await deployRunNow(services, gateway, schedule, (await read(id)).run.id);
      expect(launched).toHaveLength(1);
    });

    it('stops waiting for something else when PRO closes', async () => {
      await ana.put(`/schedules/${id}`, { ...request, deployTime: '19:50' });
      facts.inProgress = true;
      await runFrom('2026-12-28T18:50:00Z', 12);
      expect((await read(id)).run).toMatchObject({ state: 'waiting', deployAt: TOMORROW });
      facts.inProgress = false;
      await runFrom(TOMORROW, 1);
      expect(launched).toHaveLength(1);
    });
  });

  it('waits for another deployment, but not forever', async () => {
    facts.inProgress = true;
    const id = await program({ repeat: 'once' });
    await runFrom(EIGHT, 5);
    await runFrom('2026-12-28T08:00:00Z', 33);
    expect(launched).toEqual([]);
    const found = await read(id);
    expect(found).toMatchObject({
      status: 'blocked',
      run: { state: 'failed', reason: 'deploymentInProgress' },
    });
    expect(found.run.taggedAt).not.toBeNull();
  });

  it('is retired after going back from it, and never comes back by itself', async () => {
    const id = await program();
    await runFrom(EIGHT, 5);
    await runFrom('2026-12-28T08:00:00Z', 1);
    await end('pro-1', 'succeeded');
    await services.database.update(operations).set({ externalId: '90' });
    const commit = git.tags['v1.3.0']?.commit ?? '';
    clock.now = new Date('2026-12-28T08:30:00Z');
    await addOperation('back', {
      kind: 'rollback',
      commit: git.tags['v1.2.0']?.commit ?? '',
      version: 'v1.2.0',
      replacedCommit: commit,
      replacedVersion: 'v1.3.0',
      status: 'succeeded',
    });
    await signInAgain();
    expect((await read(id)).run).toMatchObject({
      state: 'retired',
      rollback: { version: 'v1.2.0' },
    });
    await services.database.insert(deployments).values({
      userId,
      componentId: 'api',
      environment: 'pro',
      externalId: '90',
      number: 2,
      commit,
      version: 'v1.3.0',
      title: 'Versión',
      status: 'succeeded',
      createdAt: clock.now,
    });
    const { body } = await ana.get('/projects/shop/history');
    expect(body.entries).toMatchObject([
      { name: 'v1.2.0', state: 'active' },
      {
        name: 'v1.3.0',
        state: 'retired',
        created: { scheduled: true },
      },
    ]);
  });
});

describe('what stops a version from being created', () => {
  const outbox: Mail[] = [];
  const ofGitHub = () => {
    const answer = globalThis.fetch;
    const resend = captureResend(outbox);
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
      String(input instanceof Request ? input.url : input).includes('resend')
        ? resend(input, init)
        : answer(input, init),
    );
  };

  beforeEach(async () => {
    outbox.length = 0;
    await configureMail(services);
    ofGitHub();
  });

  it('is that nothing has changed, without telling anyone', async () => {
    git.heads.develop = git.heads.main ?? '';
    git.files['package.json'] = manifest('1.2.0');
    const id = await program();
    await runFrom(EIGHT, 2);
    await runFrom('2026-12-28T08:00:00Z', 1);
    expect((await read(id)).run).toMatchObject({ state: 'unchanged', tag: null });
    expect(Object.keys(git.tags)).toEqual(['v1.2.0']);
    expect(outbox).toEqual([]);
  });

  it('is a conflict between branches', async () => {
    git.state.conflicts = true;
    const id = await program();
    await runFrom(EIGHT, 5);
    expect((await read(id)).run).toMatchObject({
      state: 'failed',
      reason: 'conflict',
      branches: ['staging', 'main'],
    });
    expect(outbox.map(({ subject }) => subject)).toEqual([
      'No se ha creado v1.3.0 de Tienda · API',
    ]);
    expect(outbox[0]?.text).toContain('Motivo: staging choca con main');
    expect(outbox[0]?.text).toContain(`/schedules/${id}`);
  });

  it('is the CI, once it has had its time', async () => {
    others[`GET ${REPO}/commits/${git.heads.develop}/check-runs`] = checkRuns(null);
    const id = await program();
    await runFrom(EIGHT, 10);
    expect((await read(id)).run).toMatchObject({ state: 'creating', reason: 'ciRunning' });
    others[`GET ${REPO}/commits/${git.heads.develop}/check-runs`] = checkRuns('failure');
    await runFrom('2026-12-28T07:10:00Z', 3);
    expect((await read(id)).run).toMatchObject({ state: 'failed', reason: 'ciFailed' });
    expect(git.tags['v1.3.0']).toBeUndefined();
  });

  it('is a big change, which waits for someone', async () => {
    git.files['package.json'] = manifest('1.2.0');
    git.heads.develop = git.add('feat!: Otra forma de pagar', [git.heads.develop ?? '']);
    const id = await program();
    await runFrom(EIGHT, 3);
    expect((await read(id)).run).toMatchObject({ state: 'review', tag: 'v2.0.0' });
    expect(outbox.map(({ subject }) => subject)).toEqual(['v2.0.0 de Tienda · API te espera']);
    expect(outbox[0]?.text).toContain('/components/api/versions/new?level=major');
    expect(git.tags['v2.0.0']).toBeUndefined();
  });

  it('is that Nexus was not running', async () => {
    const id = await program();
    await runFrom('2026-12-28T12:00:00Z', 1);
    expect((await read(id)).run).toMatchObject({ state: 'failed', reason: 'missed' });
  });

  it('is that Nexus stopped halfway', async () => {
    const id = await program();
    await runFrom(EIGHT, 2);
    await runFrom('2026-12-28T12:00:00Z', 3);
    expect((await read(id)).run).toMatchObject({ state: 'failed', reason: 'missed' });
    expect(git.tags['v1.3.0']).toBeUndefined();
  });

  it('can be fixed and rehearsed again', async () => {
    git.state.conflicts = true;
    const id = await program({ action: 'create', deployTime: undefined, repeat: 'once' });
    await runFrom(EIGHT, 5);
    const failed = await read(id);
    expect(failed.status).toBe('blocked');
    git.state.conflicts = false;
    await signInAgain();
    const { body } = await ana.post(`/schedules/${id}/runs/${failed.run.id}/repeat`);
    expect(body).toMatchObject({ status: 'done', run: { state: 'creating', reason: null } });
    await runFrom('2026-12-28T07:10:00Z', 5);
    expect((await read(id)).run).toMatchObject({ state: 'created', tag: 'v1.3.0' });
    expect((await ana.get('/schedules')).body).toEqual([]);
  });

  it('tells when it has reached PRO, with the way back', async () => {
    const id = await program();
    await runFrom(EIGHT, 5);
    await runFrom('2026-12-28T08:00:00Z', 1);
    await end('pro-1', 'succeeded');
    await sendAlert(services, await describeSuccess(await getTask(services, userId, 'pro-1')));
    expect(outbox.map(({ subject }) => subject)).toEqual([
      'PRO · v1.3.0 de Tienda · API está en PRO',
    ]);
    expect(outbox[0]?.text).toContain(`/schedules/${id}`);
  });
});

describe('the number', () => {
  const tagFor = async (level: string, message: string) => {
    git.files['package.json'] = manifest('1.2.0');
    git.heads.develop = git.add(message, [git.heads.main ?? '']);
    others[`GET ${REPO}/commits/${git.heads.develop}/check-runs`] = checkRuns('success');
    others[`GET ${REPO}/commits/${git.heads.develop}/status`] = {
      state: 'pending',
      total_count: 0,
    };
    const id = await program({ level });
    await runFrom(EIGHT, 5);
    return (await read(id)).run.tag;
  };

  it('is recommended by what has changed', async () => {
    expect(await tagFor('recommended', 'fix: Corrige la hora')).toBe('v1.2.1');
  });

  it('grows with what is new', async () => {
    expect(await tagFor('recommended', 'feat: Pagos con Bizum')).toBe('v1.3.0');
  });

  it('can be decided beforehand', async () => {
    expect(await tagFor('patch', 'feat: Pagos con Bizum')).toBe('v1.2.1');
  });
});

describe('a tag that already deploys', () => {
  const together = { deployTime: null };

  it('is created and deployed at once', async () => {
    await deploysWithTag();
    const id = await program(together);
    await runFrom(EIGHT, 5);
    const [operation] = await services.database
      .select()
      .from(operations)
      .where(and(eq(operations.method, 'tag'), eq(operations.version, 'v1.3.0')));
    expect(operation).toMatchObject({ trigger: 'schedule', status: 'running' });
    expect(launched).toEqual([]);
    const [run] = await services.database.select().from(scheduleRuns);
    expect(run).toMatchObject({ scheduleId: id, status: 'launched', operationId: operation?.id });
  });

  it('waits for approval before existing', async () => {
    await deploysWithTag();
    const id = await program({ ...together, requireApproval: true });
    await runFrom(EIGHT, 10);
    expect(git.tags['v1.3.0']).toBeUndefined();
    await signInAgain();
    const { run } = await read(id);
    expect(run.state).toBe('approval');
    await ana.post(`/schedules/${id}/runs/${run.id}/deploy`);
    await runFrom('2026-12-28T07:20:00Z', 5);
    expect(git.tags['v1.3.0']).toBeDefined();
  });

  it('waits with its deployment until PRO opens', async () => {
    await deploysWithTag();
    await ana.post('/rules', { kind: 'noProOnWeekends', enabled: true, componentIds: null });
    const id = await program({ ...together, date: '2026-12-26', repeat: 'daily' });
    await runFrom('2026-12-26T07:00:00Z', 5);
    expect((await read(id)).run).toMatchObject({
      state: 'waiting',
      tag: null,
      deployAt: EIGHT_ISO,
      movedFrom: '2026-12-26T07:00:00.000Z',
      movedBy: 'weekend',
    });
    await runFrom('2026-12-27T07:00:00Z', 5);
    expect(git.tags['v1.3.0']).toBeUndefined();
    const { run, runs } = await read(id);
    expect([run.state, runs[0].state]).toEqual(['waiting', 'replaced']);
    await runFrom(EIGHT, 10);
    expect(git.tags['v1.3.0']).toBeDefined();
  });

  it('can be deployed by hand while PRO is closed', async () => {
    await deploysWithTag();
    await ana.post('/rules', { kind: 'noProOnWeekends', enabled: true, componentIds: null });
    const id = await program({ ...together, date: '2026-12-26' });
    await runFrom('2026-12-26T07:00:00Z', 2);
    await signInAgain();
    await ana.post(`/schedules/${id}/runs/${(await read(id)).run.id}/deploy`);
    await runFrom('2026-12-26T07:05:00Z', 5);
    expect(git.tags['v1.3.0']).toBeDefined();
  });

  it('cannot be scheduled apart from its deployment, nor the other way round', async () => {
    const refused = await ana.post('/schedules', { ...request, ...together });
    expect(refused).toMatchObject({ status: 409, body: { reason: 'workflow' } });
    await deploysWithTag();
    expect((await ana.post('/schedules', request)).body.reason).toBe('workflow');
    const only = { ...request, action: 'create', deployTime: undefined };
    expect((await ana.post('/schedules', only)).body.reason).toBe('workflow');
  });
});

describe('the last version that is not deployed', () => {
  const latest = {
    ...request,
    action: 'deploy',
    level: undefined,
    deployTime: undefined,
    release: { kind: 'latest' },
  };

  beforeEach(() => {
    const commit = git.heads.develop ?? '';
    git.tags['v1.3.0'] = { commit };
    others[`GET ${REPO}/commits/tags%2Fv1.3.0`] = {
      sha: commit,
      commit: { message: 'Versión 1.3.0' },
      parents: [],
    };
  });

  it('is deployed once', async () => {
    const id = await program(latest);
    await runFrom(EIGHT, 1);
    expect(launched).toEqual([{ environment: 'pro', ref: 'v1.3.0' }]);
    await services.database
      .update(environments)
      .set({ deployedVersion: 'v1.3.0' })
      .where(eq(environments.name, 'pro'));
    await end('pro-1', 'succeeded');
    await runFrom('2027-01-04T07:00:00Z', 1);
    expect(launched).toHaveLength(1);
    const [schedule] = await services.database.select().from(schedules).where(eq(schedules.id, id));
    expect(schedule).toMatchObject({ status: 'active', blockedBy: [], lastDeploymentId: null });
    await signInAgain();
    expect((await read(id)).lastRun.outcome).toBe('unchanged');
    expect((await ana.get('/projects/shop/history')).body.entries).toMatchObject([
      { state: 'unchanged', name: null },
      { state: 'active', name: 'v1.3.0' },
    ]);
  });

  it('stays out once someone went back from it', async () => {
    await program(latest);
    await addOperation('back', {
      kind: 'rollback',
      replacedCommit: git.heads.develop ?? '',
      status: 'succeeded',
    });
    await runFrom(EIGHT, 1);
    expect(launched).toEqual([]);
  });
});

it('asks for PRO and for times in order', async () => {
  const { confirmation: _, ...unconfirmed } = request;
  expect((await ana.post('/schedules', unconfirmed)).body.reason).toBe('confirmation');
  expect((await ana.post('/schedules', { ...request, deployTime: '08:00' })).status).toBe(400);
  expect((await ana.get('/schedules/targets')).body).toMatchObject([{ tagDeploys: false }]);
});

describe('the history', () => {
  const history = async () => {
    await signInAgain();
    return (await ana.get('/projects/shop/history')).body.entries;
  };
  const runs = () => services.database.select().from(scheduleRuns);
  const deploy = {
    action: 'deploy',
    environment: 'pre',
    release: { kind: 'branch', branch: 'main' },
    level: undefined,
    deployTime: undefined,
    confirmation: undefined,
  };

  it('starts with nothing', async () => {
    expect(await history()).toEqual([]);
  });

  it('tells what was planned and what Nexus did by itself', async () => {
    const id = await program();
    await runFrom(EIGHT, 5);
    const automatic = { scheduled: true, author: null, scheduleId: id };
    const at = '2026-12-28T08:00:00.000Z';
    expect(await history()).toMatchObject([
      {
        name: 'v1.3.0',
        state: 'pending',
        created: { kind: 'created', ...automatic },
        planned: { at, ...automatic },
        ways: { hand: false, scheduled: true },
      },
    ]);
    const path = '/components/api/history/v1.3.0';
    expect((await ana.get(path)).body).toMatchObject({
      waiting: { scheduleId: id },
      schedule: { id },
    });
    await runFrom(at, 1);
    await end('pro-1', 'succeeded');
    expect((await ana.get(path)).body).toMatchObject({
      waiting: null,
      schedule: { id },
      places: { pro: { kind: 'deployed', operationId: 'pro-1', ...automatic } },
    });
  });

  it('remembers who decided not to deploy', async () => {
    const id = await program();
    await runFrom(EIGHT, 5);
    await signInAgain();
    await ana.post(`/schedules/${id}/runs/${(await read(id)).run.id}/skip`);
    expect((await ana.get('/components/api/history/v1.3.0')).body).toMatchObject({
      state: 'pending',
      planned: null,
      steps: [{ kind: 'created' }, { kind: 'skipped', scheduled: false, author: 'ana' }],
    });
  });

  it('keeps the runs that ended without a version', async () => {
    await program({ ...deploy, time: '10:00', repeat: 'daily' });
    facts.version = 'missing';
    await runFrom('2026-12-28T09:00:00Z', 1);
    const [run] = await runs();
    expect(await history()).toMatchObject([
      {
        id: run?.id,
        name: null,
        action: 'deploy',
        state: 'failed',
        failure: 'versionUnavailable',
        places: { pre: { kind: 'ran', runId: run?.id }, pro: null },
      },
    ]);
    expect((await ana.get(`/schedules/runs/${run?.id}`)).body).toMatchObject({
      run: { action: 'deploy', environment: 'pre', state: 'failed' },
    });
  });

  it('does not take for a retry what someone deployed by hand', async () => {
    await program(deploy);
    await runFrom(EIGHT, 1);
    await end('pre-1', 'failed');
    await services.database.update(operations).set({ commit: 'c1', externalId: '90' });
    clock.now = new Date('2026-12-28T10:00:00Z');
    const again = { environment: 'pre', status: 'succeeded' } as const;
    const [run] = await runs();
    const state = async () => (await ana.get(`/schedules/runs/${run?.id}`)).body.run.state;
    await signInAgain();
    await addOperation('unrelated', { ...again, externalId: '91' });
    expect(await state()).toBe('failed');
    await addOperation('retry', { ...again, externalId: '90' });
    expect(await state()).toBe('deployed');
  });

  it('is only for its owner', async () => {
    await program();
    await runFrom(EIGHT, 5);
    const [run] = await runs();
    const leo = await signIn(services, 'leo');
    expect((await leo.get('/projects/shop/history')).status).toBe(404);
    expect((await leo.get('/components/api/history/v1.3.0')).status).toBe(404);
    expect((await leo.get(`/schedules/runs/${run?.id}`)).status).toBe(404);
  });

  it('stays without its schedule, which no longer does anything', async () => {
    const id = await program();
    await runFrom(EIGHT, 5);
    await signInAgain();
    expect((await ana.delete(`/schedules/${id}`)).status).toBe(204);
    expect((await ana.get(`/schedules/${id}`)).status).toBe(404);
    expect((await ana.delete(`/schedules/${id}`)).status).toBe(404);
    expect((await ana.get('/schedules')).body).toEqual([]);
    await runFrom('2026-12-28T08:00:00Z', 2);
    await runFrom('2027-01-04T07:00:00Z', 2);
    expect(launched).toEqual([]);

    expect(await history()).toMatchObject([{ state: 'pending', name: 'v1.3.0', planned: null }]);
    const { body } = await ana.get('/components/api/history/v1.3.0');
    expect(body).toMatchObject({ steps: [{}, { kind: 'skipped' }], schedule: null });
    const [run] = await runs();
    const path = `/schedules/runs/${run?.id}`;
    expect((await ana.get(path)).body).toMatchObject({
      schedule: { deleted: true },
      current: false,
    });
    const decision = await ana.post(`/schedules/${id}/runs/${run?.id}/deploy`);
    expect(decision.status).toBe(404);
  });

  it('never starts what is deleted while another one is starting', async () => {
    await program(deploy);
    const id = await program({ ...deploy, time: '08:01' });
    interrupt = async () => {
      interrupt = undefined;
      await signInAgain();
      expect((await ana.delete(`/schedules/${id}`)).status).toBe(204);
    };
    await runFrom('2026-12-28T07:01:00Z', 1);
    expect(launched).toHaveLength(1);
    expect(await runs()).toHaveLength(1);
  });

  it('lasts for a year, and then its deleted schedule goes too', async () => {
    const kept = await program({ time: '08:00' });
    const id = await program(deploy);
    await runFrom(EIGHT, 5);
    await signInAgain();
    await ana.delete(`/schedules/${id}`);
    clock.now = new Date('2027-12-28T06:00:00Z');
    await purgeRuns(services);
    expect(await services.database.select().from(scheduleRuns)).toHaveLength(2);
    clock.now = new Date('2027-12-28T08:00:00Z');
    await services.database.update(scheduleRuns).set({ attemptAt: null });
    await purgeRuns(services);
    expect(await services.database.select().from(scheduleRuns)).toEqual([]);
    expect(await services.database.select().from(schedules)).toMatchObject([{ id: kept }]);
  });
});
