import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { openSession } from '../src/auth/sessions';
import { components, deployments, environments, schedules, users } from '../src/db/schema';
import type { DeploymentFacts } from '../src/domain/rules';
import {
  type DeploymentGateway,
  type DeploymentRequest,
  runDueSchedules,
} from '../src/schedules/runner';
import type { Services } from '../src/services';
import { seedUser } from './fixtures';
import { Browser, captureResend, configureMail, createTestServices, type Mail } from './support';

const COMMIT = 'e'.repeat(40);
const request = {
  componentId: 'api',
  environment: 'pro',
  release: { kind: 'version', commit: COMMIT, version: 'v1.30.0' },
  date: '2026-12-24',
  time: '03:00',
  repeat: 'once',
  requireCi: true,
  requirePre: true,
  requireIdle: true,
  requireApproval: false,
  confirmation: 'PRO',
};
const recurring = {
  ...request,
  environment: 'pre',
  release: { kind: 'branch', branch: 'main' },
  repeat: 'daily',
};

let services: Services;
let clock: { now: Date };
let facts: DeploymentFacts;
let started: DeploymentRequest[];
let gateway: DeploymentGateway;

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  ({ services, clock } = await createTestServices(await createTestDatabase()));
  await seedUser(services.database, 'ana');
  facts = {
    ci: 'passed',
    workedInPre: true,
    inProgress: false,
    version: 'available',
    serverOffline: false,
    retired: false,
  };
  started = [];
  const keys = () => started.map(({ idempotencyKey }) => idempotencyKey);
  gateway = {
    findStarted: async (_, __, key) =>
      keys().includes(key) ? `op-${keys().indexOf(key) + 1}` : null,
    start: async (_, deployment, judge) => {
      const verdict = await judge(facts);
      if (verdict.kind !== 'allowed') return verdict;
      return { kind: 'started', deploymentId: `op-${started.push(deployment)}` };
    },
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function signIn(userId: string, { verified = true } = {}) {
  const { token } = await openSession(services, userId, 'active', 'password', {
    device: 'Test',
    place: null,
  });
  if (!verified) clock.now = new Date(clock.now.getTime() + 13 * 60 * 60_000);
  const browser = new Browser(services);
  browser.useToken(token);
  return browser;
}

async function stored() {
  const [schedule] = await services.database.select().from(schedules);
  if (!schedule) throw new Error('No schedule');
  return schedule;
}

async function runAt(moment: string) {
  clock.now = new Date(moment);
  await runDueSchedules(services, gateway);
}

describe('schedules', () => {
  it('are created, changed, paused, resumed and removed', async () => {
    const ana = await signIn('ana');
    const created = await ana.post('/schedules', request);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      status: 'active',
      release: request.release,
      nextRunAt: '2026-12-24T02:00:00.000Z',
    });
    const path = `/schedules/${created.body.id}`;
    const changed = await ana.put(path, { ...request, time: '04:30' });
    expect(changed.body.nextRunAt).toBe('2026-12-24T03:30:00.000Z');
    expect((await ana.post(`${path}/pause`)).body.status).toBe('paused');
    expect((await ana.post(`${path}/pause`)).status).toBe(409);
    expect((await ana.post(`${path}/resume`)).body.status).toBe('active');
    expect((await ana.get('/schedules')).body).toMatchObject([{ component: 'Tienda · API' }]);
    expect((await ana.delete(path)).status).toBe(204);
    expect((await ana.get('/schedules')).body).toEqual([]);
  });

  it('tell what they wait for and how the last run went', async () => {
    const ana = await signIn('ana');
    const { body } = await ana.post('/schedules', recurring);
    const read = async () => (await ana.get(`/schedules/${body.id}`)).body;
    expect(await read()).toMatchObject({ target: 'server', waitingUntil: null, lastRun: null });

    facts.ci = 'running';
    await runAt('2026-12-24T02:00:00Z');
    expect(await read()).toMatchObject({
      blockedBy: ['ciRunning'],
      waitingUntil: '2026-12-24T02:30:00.000Z',
      lastRun: null,
    });

    facts.ci = 'failed';
    await runAt('2026-12-24T02:01:00Z');
    expect(await read()).toMatchObject({
      status: 'active',
      waitingUntil: null,
      lastRun: { at: '2026-12-24T02:00:00.000Z', outcome: 'blocked' },
      checksUrl: 'https://github.com/demo/api/actions?query=branch%3Amain',
    });
    expect((await ana.get('/schedules/other')).status).toBe(404);
  });

  it('send one email when a day is missed', async () => {
    const outbox: Mail[] = [];
    vi.stubGlobal('fetch', captureResend(outbox));
    await configureMail(services);
    const { body } = await (await signIn('ana')).post('/schedules', request);
    facts.workedInPre = false;
    await runAt('2026-12-24T02:00:00Z');
    await runAt('2026-12-24T02:01:00Z');
    expect(outbox.map(({ subject }) => subject)).toEqual([
      'PRO · No se ha desplegado Tienda · API',
    ]);
    expect(outbox[0]?.text).toContain('Motivo: Sin pasar por PRE');
    expect(outbox[0]?.text).toContain(`/schedules/${body.id}`);
  });

  it('offer only what can be deployed', async () => {
    const { database } = services;
    const ana = await signIn('ana');
    expect((await ana.get('/schedules/targets')).body).toEqual([]);

    await database
      .update(environments)
      .set({ workflow: 'deploy.yml', workflowInput: 'tag', workflowAccepts: 'tag' })
      .where(eq(environments.name, 'pro'));
    await database
      .update(environments)
      .set({ workflow: 'deploy.yml', workflowInput: 'ref' })
      .where(eq(environments.name, 'pre'));
    expect((await ana.get('/schedules/targets')).body).toEqual([
      {
        id: 'api',
        name: 'Tienda · API',
        target: 'server',
        tagDeploys: null,
        environments: [
          { name: 'pre', branch: 'develop', deployed: null },
          { name: 'pro', branch: null, deployed: 'v1.2.0' },
        ],
      },
    ]);

    const release = (number: number, commit: string, version: string | null) => ({
      userId: 'ana',
      componentId: 'api',
      environment: 'pre' as const,
      externalId: `pre_${number}`,
      number,
      commit,
      version,
      title: 'Cambio',
      status: 'succeeded' as const,
      createdAt: clock.now,
    });
    await database
      .insert(deployments)
      .values([release(1, COMMIT, 'v1.30.0'), release(2, 'f'.repeat(40), null)]);
    expect((await ana.get('/schedules/targets/api/pro')).body).toEqual([
      { commit: COMMIT, version: 'v1.30.0', number: null },
    ]);
    expect((await ana.get('/schedules/targets/api/pre')).body).toHaveLength(2);
    expect((await ana.get('/schedules/targets/api/other')).status).toBe(404);
  });

  it('refuse a past moment and invalid data', async () => {
    const ana = await signIn('ana');
    const past = await ana.post('/schedules', { ...request, date: '2026-12-23' });
    expect(past).toMatchObject({ status: 400, body: { reason: 'past' } });
    for (const change of [{ date: '2026-02-30' }, { time: '25:00' }, { repeat: 'hourly' }]) {
      expect((await ana.post('/schedules', { ...request, ...change })).status).toBe(400);
    }
    expect((await ana.post('/schedules', { ...request, componentId: 'web' })).status).toBe(404);
  });

  it('ask for the word PRO', async () => {
    const ana = await signIn('ana');
    const { confirmation: _, ...unconfirmed } = request;
    expect((await ana.post('/schedules', unconfirmed)).body.reason).toBe('confirmation');
  });

  it('ask for a recent identity check only for PRO', async () => {
    const ana = await signIn('ana', { verified: false });
    expect((await ana.post('/schedules', { ...request, date: '2026-12-30' })).status).toBe(403);
    expect((await ana.post('/schedules', recurring)).status).toBe(201);
  });

  it('belong to one user', async () => {
    await seedUser(services.database, 'leo');
    const { body } = await (await signIn('ana')).post('/schedules', request);
    const leo = await signIn('leo');
    expect((await leo.get('/schedules')).body).toEqual([]);
    expect((await leo.delete(`/schedules/${body.id}`)).status).toBe(404);
    expect((await leo.put(`/schedules/${body.id}`, request)).status).toBe(404);
  });
});

describe('due schedules', () => {
  it('start once, at their time', async () => {
    await (await signIn('ana')).post('/schedules', { ...request, requireApproval: true });
    await runAt('2026-12-24T01:59:00Z');
    expect(started).toEqual([]);
    await runAt('2026-12-24T02:00:00Z');
    await runAt('2026-12-24T02:01:00Z');
    expect(started).toMatchObject([
      {
        ref: 'v1.30.0',
        expectedCommit: COMMIT,
        environment: 'pro',
        requiresApproval: true,
      },
    ]);
    expect(await stored()).toMatchObject({ status: 'done', lastDeploymentId: 'op-1' });
  });

  it('follow a branch and repeat', async () => {
    await (await signIn('ana')).post('/schedules', recurring);
    await runAt('2026-12-24T02:00:00Z');
    await runAt('2026-12-25T02:00:00Z');
    expect(started.map(({ ref }) => ref)).toEqual(['main', 'main']);
    expect((await stored()).nextRunAt).toEqual(new Date('2026-12-26T02:00:00Z'));
  });

  it('stop when a condition is not met', async () => {
    facts.ci = 'failed';
    await (await signIn('ana')).post('/schedules', request);
    await runAt('2026-12-24T02:00:00Z');
    expect(started).toEqual([]);
    expect(await stored()).toMatchObject({ status: 'blocked', blockedBy: ['ciFailed'] });
  });

  it('wait for a running CI and then start', async () => {
    facts.ci = 'running';
    await (await signIn('ana')).post('/schedules', request);
    await runAt('2026-12-24T02:00:00Z');
    expect(await stored()).toMatchObject({ status: 'active', blockedBy: ['ciRunning'] });
    facts.ci = 'passed';
    await runAt('2026-12-24T02:01:00Z');
    expect(started).toHaveLength(1);
    expect((await stored()).blockedBy).toEqual([]);
  });

  it('give up after the grace period but keep the next repetition', async () => {
    facts.inProgress = true;
    await (await signIn('ana')).post('/schedules', recurring);
    await runAt('2026-12-24T02:00:00Z');
    await runAt('2026-12-24T02:30:00Z');
    expect(await stored()).toMatchObject({
      status: 'active',
      blockedBy: ['deploymentInProgress'],
      nextRunAt: new Date('2026-12-25T02:00:00Z'),
    });
  });

  it('never start long after their time', async () => {
    await (await signIn('ana')).post('/schedules', request);
    await runAt('2026-12-24T05:00:00Z');
    expect(started).toEqual([]);
    expect(await stored()).toMatchObject({ status: 'blocked', blockedBy: ['missed'] });
  });

  it('recognise a deployment started before a crash', async () => {
    await (await signIn('ana')).post('/schedules', request);
    const { start } = gateway;
    gateway.start = async (...args) => {
      await start(...args);
      throw new Error('Connection lost');
    };
    await runAt('2026-12-24T02:00:00Z');
    facts.inProgress = true;
    await runAt('2026-12-24T02:01:00Z');
    expect(started).toHaveLength(1);
    expect(await stored()).toMatchObject({ status: 'done', lastDeploymentId: 'op-1' });
  });

  it('start once when two runs overlap', async () => {
    await (await signIn('ana')).post('/schedules', request);
    clock.now = new Date('2026-12-24T02:00:00Z');
    await Promise.all([runDueSchedules(services, gateway), runDueSchedules(services, gateway)]);
    expect(started).toHaveLength(1);
  });

  it('respect a change made while they run', async () => {
    const ana = await signIn('ana');
    const { body } = await ana.post('/schedules', request);
    facts.ci = 'failed';
    const { start } = gateway;
    gateway.start = async (...args) => {
      await ana.put(`/schedules/${body.id}`, { ...request, date: '2026-12-29' });
      return start(...args);
    };
    await runAt('2026-12-24T02:00:00Z');
    expect(await stored()).toMatchObject({
      status: 'active',
      nextRunAt: new Date('2026-12-29T02:00:00Z'),
    });
  });

  it('do not run while paused or for a disabled user', async () => {
    const ana = await signIn('ana');
    const { body } = await ana.post('/schedules', request);
    await ana.post(`/schedules/${body.id}/pause`);
    await runAt('2026-12-24T02:00:00Z');
    await services.database.update(schedules).set({ status: 'active' });
    await services.database.update(users).set({ status: 'disabled' });
    await runAt('2026-12-24T02:01:00Z');
    expect(started).toEqual([]);
  });
});

describe('rules', () => {
  it('apply to the chosen components only', async () => {
    const ana = await signIn('ana');
    const relaxed = { ...recurring, requireCi: false };
    await ana.post('/schedules', relaxed);
    facts.ci = 'failed';
    const rule = { kind: 'ciPassed', enabled: true, componentIds: ['web'] };
    const { body } = await ana.post('/rules', rule);
    await runAt('2026-12-24T02:00:00Z');
    expect(started).toHaveLength(1);
    expect((await ana.put(`/rules/${body.id}`, { ...rule, componentIds: null })).status).toBe(204);
    await runAt('2026-12-25T02:00:00Z');
    expect(started).toHaveLength(1);
    await ana.put(`/rules/${body.id}`, { ...rule, componentIds: null, enabled: false });
    await runAt('2026-12-26T02:00:00Z');
    expect(started).toHaveLength(2);
  });

  it('are listed with their components and removed', async () => {
    const ana = await signIn('ana');
    const rule = { kind: 'proAfterPre', enabled: true, componentIds: ['web', 'api'] };
    const { body } = await ana.post('/rules', rule);
    await ana.post('/rules', { ...rule, kind: 'noProOnWeekends', componentIds: null });
    await services.database.delete(components).where(eq(components.id, 'web'));
    const listed = (await ana.get('/rules')).body;
    expect(listed).toHaveLength(2);
    expect(listed).toContainEqual({
      id: body.id,
      kind: 'proAfterPre',
      enabled: true,
      closesAt: null,
      opensAt: null,
      components: [{ id: 'api', name: 'Tienda · API' }],
    });
    expect((await ana.delete(`/rules/${body.id}`)).status).toBe(204);
    expect((await ana.delete(`/rules/${body.id}`)).status).toBe(404);
  });

  it('refuse components of another user', async () => {
    await seedUser(services.database, 'leo');
    await services.database
      .update(components)
      .set({ id: 'other' })
      .where(and(eq(components.userId, 'leo'), eq(components.id, 'web')));
    const ana = await signIn('ana');
    const rule = { kind: 'ciPassed', enabled: true, componentIds: ['other'] };
    expect((await ana.post('/rules', rule)).status).toBe(404);
  });

  const night = { kind: 'noProInHours', enabled: true, closesAt: '20:00', opensAt: '08:00' };
  const nightly = { ...request, time: '21:00', repeat: 'daily' };

  it('need two different hours to close', async () => {
    const ana = await signIn('ana');
    for (const hours of [{ opensAt: '20:00' }, { opensAt: undefined }, { closesAt: '25:00' }]) {
      const refused = await ana.post('/rules', { ...night, componentIds: null, ...hours });
      expect(refused.status).toBe(400);
    }
  });

  it('move a deployment to when PRO opens', async () => {
    const ana = await signIn('ana');
    await ana.post('/rules', { ...night, componentIds: ['api'] });
    const { body } = await ana.post('/schedules', nightly);
    await runAt('2026-12-24T20:00:00Z');
    expect(started).toEqual([]);
    expect((await ana.get(`/schedules/${body.id}`)).body).toMatchObject({
      status: 'active',
      blockedBy: ['hours'],
      waitingUntil: '2026-12-25T07:00:00.000Z',
    });
    await runAt('2026-12-25T06:59:00Z');
    expect(started).toEqual([]);
    facts.ci = 'running';
    await runAt('2026-12-25T07:00:00Z');
    expect((await stored()).blockedBy).toEqual(['ciRunning']);
    facts.ci = 'passed';
    await runAt('2026-12-25T07:20:00Z');
    expect(started).toHaveLength(1);
    expect(await stored()).toMatchObject({
      nextRunAt: new Date('2026-12-25T20:00:00Z'),
      movedTo: null,
      blockedBy: [],
    });
  });

  it('move a deployment from the weekend to Monday, once', async () => {
    const ana = await signIn('ana');
    await ana.post('/rules', { kind: 'noProOnWeekends', enabled: true, componentIds: null });
    await ana.post('/schedules', { ...nightly, date: '2026-12-26' });
    await runAt('2026-12-26T20:00:00Z');
    await runAt('2026-12-27T20:00:00Z');
    expect(started).toEqual([]);
    await runAt('2026-12-28T20:00:00Z');
    expect(started).toHaveLength(1);
    expect((await stored()).nextRunAt).toEqual(new Date('2026-12-29T20:00:00Z'));
  });

  it('leave PRE alone', async () => {
    const ana = await signIn('ana');
    await ana.post('/rules', { ...night, componentIds: null });
    await ana.post('/schedules', { ...nightly, environment: 'pre' });
    await runAt('2026-12-24T20:00:00Z');
    expect(started).toHaveLength(1);
  });

  it('tell when they never let it be deployed', async () => {
    const ana = await signIn('ana');
    await ana.post('/rules', { ...night, componentIds: null });
    await ana.post('/rules', { ...night, closesAt: '08:00', opensAt: '20:00', componentIds: null });
    await ana.post('/schedules', { ...nightly, repeat: 'once' });
    await runAt('2026-12-24T20:00:00Z');
    expect(await stored()).toMatchObject({ status: 'blocked', blockedBy: ['hours'] });
  });

  it('are counted before scheduling', async () => {
    const ana = await signIn('ana');
    await ana.post('/rules', { ...night, componentIds: null });
    const preview = async (changes: object) =>
      (await ana.post('/schedules/preview', { ...nightly, ...changes })).body;
    expect(await preview({})).toEqual({
      createAt: null,
      deployAt: '2026-12-25T07:00:00.000Z',
      movedFrom: '2026-12-24T20:00:00.000Z',
      movedBy: 'hours',
    });
    const both = { action: 'both', level: 'recommended', time: '18:00', deployTime: '21:00' };
    expect(await preview(both)).toMatchObject({
      createAt: '2026-12-24T17:00:00.000Z',
      deployAt: '2026-12-25T07:00:00.000Z',
    });
    expect(await preview({ ...both, time: '21:00', deployTime: null })).toMatchObject({
      createAt: '2026-12-25T07:00:00.000Z',
      deployAt: '2026-12-25T07:00:00.000Z',
    });
    expect(await preview({ environment: 'pre' })).toMatchObject({ movedBy: null });
  });
});
