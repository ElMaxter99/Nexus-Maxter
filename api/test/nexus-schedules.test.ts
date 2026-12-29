import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { openSession } from '../src/auth/sessions';
import { nexusRuns, nexusSteps, users } from '../src/db/schema';
import { saveIntegration } from '../src/integrations/settings';
import { purgeNexusRuns } from '../src/nexus/history';
import { installedMigrations } from '../src/nexus/releases';
import { runNexusSchedules } from '../src/nexus/schedule-runs';
import type { Services } from '../src/services';
import { answerCalls, type Call, failure, pem, type Reply } from './network';
import {
  type Browser,
  captureResend,
  configureMail,
  createTestServices,
  type Mail,
  signIn,
} from './support';

const API = 'https://api.github.com';
const REPO = `${API}/repos/ElMaxter99/Nexus-Maxter`;
const HEAD = 'a'.repeat(40);
/** A Monday, at eight in Madrid. */
const EIGHT = '2026-12-28T07:00:00Z';
const NINE = '2026-12-28T08:00:00Z';
const both = {
  action: 'both',
  level: 'recommended',
  date: '2026-12-28',
  time: '08:00',
  deployTime: '09:00',
  repeat: 'weekly',
  requireIdle: true,
  requireApproval: false,
};
const { level: _, deployTime: __, ...rest } = both;
const deployOnly = { ...rest, action: 'deploy' };

type Deployment = { id: number; version: string; conclusion: string | null; at: string };

let services: Services;
let clock: { now: Date };
let admin: Browser;
let calls: Call[];
let outbox: Mail[];
let releases: { version: string; prerelease: boolean }[];
let deployments: Deployment[];
let changes: string[];
let ci: string | null;
let sql: string;
let steps: { name: string; status: string; conclusion: string }[];
let others: Record<string, Reply>;
let drafted: string;

const workflowRun = ({ id, version, conclusion, at }: Deployment) => ({
  id,
  path: '.github/workflows/deploy.yml',
  display_title: `Desplegar Nexus ${version}`,
  status: conclusion ? 'completed' : 'in_progress',
  conclusion,
  html_url: `https://github.com/runs/${id}`,
  created_at: at,
  updated_at: at,
});
const comparison = () => ({
  total_commits: changes.length,
  commits: changes.map((message, at) => ({
    sha: `c${at}`,
    commit: { message },
    parents: at ? [{ sha: `c${at - 1}` }] : [],
  })),
});
const journal = (...tags: string[]) => ({ entries: tags.map((tag) => ({ tag })) });

function answer() {
  const last = releases[0]?.version;
  answerCalls(calls, {
    [`GET ${REPO}/installation`]: { id: 5 },
    [`POST ${API}/app/installations/5/access_tokens`]: { token: 'ghs_demo' },
    [`GET ${REPO}/actions/workflows/deploy.yml/runs`]: () => ({
      workflow_runs: deployments.map(workflowRun),
    }),
    [`POST ${REPO}/actions/workflows/deploy.yml/dispatches`]: ({ body }: Call) => {
      const id = deployments.length + 1;
      const { version } = JSON.parse(body).inputs;
      deployments.unshift({ id, version, conclusion: null, at: clock.now.toISOString() });
      return { workflow_run_id: id };
    },
    [`GET ${REPO}/releases`]: () =>
      releases.map(({ version, prerelease }) => ({
        tag_name: version,
        draft: false,
        prerelease,
        published_at: '2026-12-24T10:00:00Z',
      })),
    [`GET ${REPO}/branches/master`]: { commit: { sha: HEAD } },
    [`GET ${REPO}/contents/package.json`]: () =>
      new Response('{\n  "name": "nexus",\n  "version": "1.4.0"\n}\n'),
    [`GET ${REPO}/contents/package-lock.json`]: failure(404),
    [`GET ${REPO}/contents/CHANGELOG.md`]: failure(404),
    [`GET ${REPO}/actions/workflows/ci.yml/runs`]: () => ({
      workflow_runs: [{ status: ci ? 'completed' : 'in_progress', conclusion: ci }],
    }),
    [`GET ${REPO}/git/matching-refs/tags/v`]: () =>
      releases.map(({ version }) => ({ ref: `refs/tags/${version}` })),
    [`GET ${REPO}/compare/${last}...${HEAD}`]: comparison,
    [`GET ${REPO}/contents/api/migrations/meta/_journal.json`]: ({ url }: Call) =>
      journal(...installedMigrations, ...(url.includes(HEAD) ? ['0100_new'] : [])),
    [`GET ${REPO}/contents/api/migrations/0100_new.sql`]: () => new Response(sql),
    [`GET ${REPO}/git/commits/${HEAD}`]: { tree: { sha: 'tree' } },
    [`POST ${REPO}/git/trees`]: { sha: 'new-tree' },
    [`POST ${REPO}/git/commits`]: { sha: 'b'.repeat(40) },
    [`GET ${REPO}`]: { node_id: 'R_1' },
    [`POST ${REPO}/releases`]: ({ body }: Call) => {
      drafted = JSON.parse(body).tag_name;
      return { id: 77 };
    },
    [`POST ${API}/graphql`]: { data: { updateRefs: { clientMutationId: null } } },
    [`PATCH ${REPO}/releases/77`]: () => {
      releases.unshift({ version: drafted, prerelease: true });
      return {};
    },
    'POST https://api.resend.com/emails': ({ body }: Call) =>
      captureResend(outbox)(undefined, { body }),
    ...others,
  });
}

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  ({ services, clock } = await createTestServices(await createTestDatabase()));
  services.release = { version: 'v1.4.0', repository: 'ElMaxter99/Nexus-Maxter' };
  admin = await signIn(services, 'root', 'superadmin');
  await configureMail(services);
  const { text } = await pem('pkcs8');
  calls = [];
  answerCalls(calls, {
    [`GET ${API}/app`]: { slug: 'nexus', client_id: 'Iv1.demo' },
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
  calls = [];
  outbox = [];
  releases = [{ version: 'v1.4.0', prerelease: false }];
  deployments = [{ id: 1, version: 'v1.4.0', conclusion: 'success', at: '2026-12-20T10:00:00Z' }];
  changes = ['feat: Programar versiones', 'fix: La lista no se corta'];
  ci = 'success';
  sql = 'ALTER TABLE `users` ADD `nick` text;';
  steps = [];
  others = {};
  answer();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const at = (moment: string) => {
  clock.now = new Date(moment);
};
const minute = () => at(new Date(clock.now.getTime() + 60_000).toISOString());

async function runFrom(moment: string, minutes = 1) {
  at(moment);
  for (let passed = 0; passed < minutes; passed++) {
    await runNexusSchedules(services);
    minute();
  }
}

async function program(request: object = both) {
  const { status, body } = await admin.post('/admin/nexus/schedules', request);
  expect(status).toBe(201);
  return body.id as string;
}

/** Enters again, because an identity check does not last as long as these days do. */
async function signInAgain() {
  const { token } = await openSession(services, 'root-id', 'active', 'password', {
    device: 'Mac',
    place: null,
  });
  admin = admin.copy();
  admin.useToken(token);
}

async function read(id: string) {
  await signInAgain();
  return (await admin.get(`/admin/nexus/schedules/${id}`)).body;
}

async function decide(id: string, decision: string) {
  const { run } = await read(id);
  return admin.post(`/admin/nexus/schedules/${id}/runs/${run.id}/${decision}`);
}

async function endDeployment(conclusion: string) {
  const [current] = deployments;
  if (!current) throw new Error('Nothing deployed');
  current.conclusion = conclusion;
  current.at = clock.now.toISOString();
  if (conclusion === 'success') services.release.version = current.version;
  others[`GET ${REPO}/actions/runs/${current.id}`] = workflowRun(current);
  others[`GET ${REPO}/actions/runs/${current.id}/jobs`] = {
    jobs: [{ name: 'deploy', status: 'completed', conclusion, steps }],
  };
  answer();
}

describe('the schedules of Nexus', () => {
  it('create the version at one time and deploy it at another', async () => {
    const id = await program();
    await runFrom(EIGHT);
    expect((await read(id)).run).toMatchObject({
      state: 'waiting',
      version: 'v1.5.0',
      previousVersion: 'v1.4.0',
      deployAt: '2026-12-28T08:00:00.000Z',
    });
    expect(releases[0]).toEqual({ version: 'v1.5.0', prerelease: true });
    expect(deployments).toHaveLength(1);

    await runFrom(NINE);
    expect(deployments[0]).toMatchObject({ version: 'v1.5.0' });
    expect((await read(id)).run).toMatchObject({ state: 'deploying', deploymentId: '2' });

    await endDeployment('success');
    await runFrom('2026-12-28T08:04:00Z');
    expect(await read(id)).toMatchObject({
      status: 'active',
      nextRunAt: '2027-01-04T07:00:00.000Z',
      run: { state: 'deployed', version: 'v1.5.0', unfinished: false },
    });
    expect(outbox).toMatchObject([{ subject: 'PRO · v1.5.0 de Nexus está en PRO' }]);
    expect(outbox[0]?.html).toContain(`/nexus/schedules/${id}`);

    services.release.version = 'v1.4.0';
    expect((await read(id)).run.state).toBe('retired');
  });

  it('mark the versions they create', async () => {
    await program();
    await runFrom(EIGHT);
    others[`GET ${REPO}/compare/v1.5.0...master`] = { total_commits: 0, commits: [] };
    others[`GET ${REPO}/compare/v1.4.0...v1.5.0`] = comparison();
    answer();
    await signInAgain();
    const { versions } = (await admin.get('/admin/nexus')).body;
    expect(versions).toMatchObject([
      { version: 'v1.5.0', automatic: true },
      { version: 'v1.4.0', automatic: false },
    ]);
  });

  it.each([
    ['patch', 'v1.4.1'],
    ['minor', 'v1.5.0'],
  ])('create a %s', async (level, version) => {
    const { deployTime: _, ...request } = both;
    const id = await program({ ...request, action: 'create', level });
    await runFrom(EIGHT);
    expect((await read(id)).run).toMatchObject({ state: 'created', version });
  });

  it('do nothing without changes, and tell nobody', async () => {
    changes = [];
    const id = await program();
    await runFrom(EIGHT, 5);
    await runFrom('2026-12-28T08:00:00Z');
    expect((await read(id)).run).toMatchObject({ state: 'unchanged' });
    expect(releases).toHaveLength(1);
    expect(outbox).toEqual([]);
  });

  describe('when somebody left a version without deploying', () => {
    const daily = { ...both, time: '06:00', deployTime: '08:00', repeat: 'daily' };
    const SIX = '2026-12-28T05:00:00Z';

    beforeEach(() => {
      releases.unshift({ version: 'v1.4.1', prerelease: true });
      answer();
    });

    it('deploy it at their time, with nothing new to create', async () => {
      changes = [];
      const id = await program(daily);
      await runFrom(SIX, 3);
      expect(releases).toHaveLength(2);
      expect((await read(id)).run).toMatchObject({
        action: 'deploy',
        state: 'waiting',
        version: 'v1.4.1',
        previousVersion: 'v1.4.0',
        createdVersionAt: null,
        deployAt: '2026-12-28T07:00:00.000Z',
      });
      await runFrom(EIGHT);
      expect(deployments[0]).toMatchObject({ version: 'v1.4.1' });
      await endDeployment('success');
      await runFrom('2026-12-28T07:04:00Z');
      expect((await read(id)).run).toMatchObject({ state: 'deployed', version: 'v1.4.1' });
    });

    it('deploy a newer one when there is something new', async () => {
      const id = await program(daily);
      await runFrom(SIX, 3);
      expect((await read(id)).run).toMatchObject({ action: 'both', version: 'v1.5.0' });
      await runFrom(EIGHT);
      expect(deployments.map(({ version }) => version)).toEqual(['v1.5.0', 'v1.4.0']);
    });

    it('deploy one created by hand after their time to create', async () => {
      changes = [];
      releases.shift();
      answer();
      const id = await program(daily);
      await runFrom(SIX, 3);
      expect((await read(id)).run).toMatchObject({ state: 'looking', unfinished: true });
      releases.unshift({ version: 'v1.4.1', prerelease: true });
      answer();
      await runFrom('2026-12-28T06:55:00Z', 3);
      expect(deployments).toHaveLength(1);
      await runFrom(EIGHT, 3);
      expect(deployments[0]).toMatchObject({ version: 'v1.4.1' });
      await endDeployment('success');
      await runFrom('2026-12-28T07:06:00Z');
      expect((await read(id)).run).toMatchObject({ state: 'deployed', version: 'v1.4.1' });
    });

    it('stay in the list until then, and can be called off', async () => {
      changes = [];
      releases.shift();
      answer();
      const id = await program({ ...daily, repeat: 'once' });
      await runFrom(SIX, 3);
      await signInAgain();
      const list = async () => (await admin.get('/admin/nexus/schedules')).body;
      expect(await list()).toMatchObject([{ status: 'done', run: { state: 'looking' } }]);
      expect((await decide(id, 'deploy')).status).toBe(409);
      expect((await decide(id, 'skip')).status).toBe(200);
      expect(await list()).toEqual([]);
      releases.unshift({ version: 'v1.4.1', prerelease: true });
      answer();
      await runFrom(EIGHT, 3);
      expect(deployments).toHaveLength(1);
    });

    it('leave the list when there is still nothing', async () => {
      changes = [];
      releases.shift();
      answer();
      const id = await program({ ...daily, repeat: 'once' });
      await runFrom(SIX, 3);
      await runFrom(EIGHT, 3);
      await signInAgain();
      expect((await admin.get('/admin/nexus/schedules')).body).toEqual([]);
      expect((await read(id)).run).toMatchObject({ state: 'unchanged', unfinished: false });
    });

    it.each([
      ['their time to deploy changes', '2026-12-28T08:00:00Z'],
      ['they are removed', null],
    ])('follow it when %s', async (_, moment) => {
      changes = [];
      releases.shift();
      answer();
      const id = await program(daily);
      await runFrom(SIX, 3);
      await signInAgain();
      const path = `/admin/nexus/schedules/${id}`;
      const { status } = moment
        ? await admin.put(path, { ...daily, deployTime: '09:00', confirmation: 'PRO' })
        : await admin.delete(path);
      expect(status).toBeLessThan(300);
      releases.unshift({ version: 'v1.4.1', prerelease: true });
      answer();
      await runFrom(EIGHT, 3);
      expect(deployments).toHaveLength(1);
      await runFrom('2026-12-28T08:00:00Z', 3);
      expect(deployments).toHaveLength(moment ? 2 : 1);
    });

    it('leave it alone when they only create', async () => {
      changes = [];
      const { deployTime: _, ...request } = daily;
      const id = await program({ ...request, action: 'create' });
      await runFrom(SIX, 3);
      expect((await read(id)).run).toMatchObject({ state: 'unchanged' });
    });

    it('do not insist on one that failed or that nobody wanted', async () => {
      changes = [];
      const id = await program(daily);
      await runFrom(SIX);
      expect((await decide(id, 'skip')).status).toBe(200);
      await runFrom('2026-12-29T05:00:00Z');
      await runFrom('2026-12-29T07:00:00Z');
      expect((await read(id)).run).toMatchObject({ state: 'unchanged' });

      releases.unshift({ version: 'v1.4.2', prerelease: true });
      deployments.unshift({ id: 2, version: 'v1.4.2', conclusion: 'failure', at: EIGHT });
      answer();
      await runFrom('2026-12-30T05:00:00Z');
      await runFrom('2026-12-30T07:00:00Z');
      expect((await read(id)).run).toMatchObject({ state: 'unchanged' });
    });
  });

  it('never create a big one', async () => {
    sql = 'DROP TABLE `users`;';
    const id = await program({ ...both, level: 'patch' });
    await runFrom(EIGHT, 5);
    expect((await read(id)).run).toMatchObject({ state: 'review', version: 'v2.0.0' });
    expect(releases).toHaveLength(1);
    expect(outbox).toMatchObject([{ subject: 'v2.0.0 de Nexus te espera' }]);
    expect(outbox[0]?.html).toContain('/nexus/new');
  });

  it('wait for the CI, and create nothing when it fails', async () => {
    ci = null;
    const id = await program();
    await runFrom(EIGHT, 4);
    expect((await read(id)).run).toMatchObject({ state: 'creating', reason: 'ciRunning' });
    ci = 'failure';
    await runFrom('2026-12-28T07:10:00Z', 4);
    expect((await read(id)).run).toMatchObject({ state: 'failed', reason: 'ciFailed' });
    expect(releases).toHaveLength(1);
    expect(outbox).toMatchObject([{ subject: 'No se ha creado v1.5.0 de Nexus' }]);

    ci = 'success';
    expect((await decide(id, 'repeat')).body.run).toMatchObject({ state: 'waiting' });
  });

  it('do not start when Nexus was stopped at their time', async () => {
    const id = await program();
    await runFrom('2026-12-28T12:00:00Z');
    expect((await read(id)).run).toMatchObject({ state: 'failed', reason: 'missed' });
    expect(releases).toHaveLength(1);
  });

  it('leave the projects a turn while they wait', async () => {
    ci = null;
    await program();
    at(EIGHT);
    const turns: boolean[] = [];
    for (let passed = 0; passed < 4; passed++) {
      turns.push(await runNexusSchedules(services));
      minute();
    }
    expect(turns).toEqual([true, false, true, false]);
  });
});

describe('the deployment of a schedule of Nexus', () => {
  it('takes the last version, once', async () => {
    releases.unshift({ version: 'v1.4.1', prerelease: false });
    const id = await program({ ...deployOnly, repeat: 'daily' });
    await runFrom(EIGHT);
    expect(deployments[0]).toMatchObject({ version: 'v1.4.1' });
    steps = [{ name: 'Publicar', status: 'completed', conclusion: 'failure' }];
    await endDeployment('failure');
    await runFrom('2026-12-28T07:04:00Z');
    expect((await read(id)).run).toMatchObject({ state: 'failed', version: 'v1.4.1' });
    expect(outbox).toMatchObject([{ subject: 'PRO · Ha fallado Nexus' }]);
    expect(outbox[0]?.text).toContain('Publicar');

    await runFrom('2026-12-29T07:00:00Z', 3);
    expect((await read(id)).run).toMatchObject({ state: 'unchanged' });
    expect(deployments).toHaveLength(2);
  });

  it('can be repeated when it fails', async () => {
    releases.unshift({ version: 'v1.4.1', prerelease: false });
    const id = await program(deployOnly);
    await runFrom(EIGHT);
    await endDeployment('failure');
    await runFrom('2026-12-28T07:04:00Z');
    expect((await decide(id, 'repeat')).body.run).toMatchObject({ state: 'deploying' });
    expect(deployments).toHaveLength(3);
  });

  it('needs a way back', async () => {
    releases.unshift({ version: 'v2.0.0', prerelease: false });
    const id = await program(deployOnly);
    await runFrom(EIGHT, 5);
    expect((await read(id)).run).toMatchObject({
      state: 'review',
      reason: 'irreversible',
      version: 'v2.0.0',
    });
    expect(deployments).toHaveLength(1);
    expect(outbox[0]?.text).toContain('Sin vuelta atrás');
  });

  it('waits for another one', async () => {
    releases.unshift({ version: 'v1.4.1', prerelease: false });
    deployments.unshift({ id: 9, version: 'v1.4.0', conclusion: null, at: EIGHT });
    const id = await program(deployOnly);
    await runFrom(EIGHT, 3);
    expect((await read(id)).run).toMatchObject({
      state: 'waiting',
      reason: 'deploymentInProgress',
    });
    await runFrom('2026-12-28T07:31:00Z', 3);
    expect((await read(id)).run).toMatchObject({ state: 'failed', reason: 'deploymentInProgress' });
    expect(outbox).toMatchObject([{ subject: 'PRO · No se ha desplegado Nexus' }]);
  });

  it('waits for somebody when it has to', async () => {
    const id = await program({ ...both, requireApproval: true });
    await runFrom(EIGHT);
    await runFrom(NINE, 3);
    expect((await read(id)).run).toMatchObject({ state: 'approval', version: 'v1.5.0' });
    expect(outbox).toMatchObject([{ subject: 'PRO · Nexus espera tu aprobación' }]);
    expect(deployments).toHaveLength(1);
    expect((await decide(id, 'deploy')).body.run).toMatchObject({ state: 'deploying' });
    expect(deployments[0]).toMatchObject({ version: 'v1.5.0' });
  });

  it('can be brought forward or left out', async () => {
    const id = await program();
    await runFrom(EIGHT);
    expect((await decide(id, 'skip')).body.run).toMatchObject({ state: 'skipped' });
    await runFrom(NINE, 3);
    expect(deployments).toHaveLength(1);
    expect((await decide(id, 'deploy')).body.code).toBe('alreadyDone');
  });

  it.each([
    ['skipped', 'skipped', (id: string, run: string) => admin.post(`${id}/runs/${run}/skip`)],
    ['moved', 'waiting', (id: string) => admin.put(id, { ...both, deployTime: '10:00' })],
  ])('is not launched when it is %s at the last moment', async (_, state, change) => {
    const id = await program();
    await runFrom(EIGHT);
    const { run } = await read(id);
    others[`GET ${REPO}/actions/workflows/deploy.yml/runs`] = async () => {
      others = {};
      answer();
      expect((await change(`/admin/nexus/schedules/${id}`, run.id)).status).toBe(200);
      return { workflow_runs: deployments.map(workflowRun) };
    };
    answer();
    await runFrom(NINE, 3);
    expect(deployments).toHaveLength(1);
    expect((await read(id)).run).toMatchObject({ state, reason: null });
  });

  it('is not launched twice if the answer was lost', async () => {
    const id = await program();
    await runFrom(EIGHT);
    deployments.unshift({ id: 5, version: 'v1.5.0', conclusion: null, at: NINE });
    await runFrom(NINE);
    expect((await read(id)).run).toMatchObject({ state: 'deploying', deploymentId: '5' });
    expect(deployments).toHaveLength(2);
  });
});

describe('managing the schedules of Nexus', () => {
  it('only deploys in other installations', async () => {
    services.release.repository = 'lucia/nexus';
    expect((await admin.post('/admin/nexus/schedules', both)).body.code).toBe('notSupported');
    expect((await admin.post('/admin/nexus/schedules', deployOnly)).status).toBe(201);
  });

  it('is only for the superadmin', async () => {
    const ana = await signIn(services, 'ana');
    expect((await ana.get('/admin/nexus/schedules')).status).toBe(403);
    expect((await ana.post('/admin/nexus/schedules', both)).status).toBe(403);
  });

  it('refuses to deploy before creating, and a day that has passed', async () => {
    const early = await admin.post('/admin/nexus/schedules', { ...both, deployTime: '07:00' });
    expect(early.body.code).toBe('invalidRequest');
    const past = await admin.post('/admin/nexus/schedules', {
      ...both,
      date: '2026-12-01',
      repeat: 'once',
    });
    expect(past.body).toMatchObject({ code: 'invalidRequest', reason: 'past' });
  });

  it('pauses, resumes, changes and removes', async () => {
    const id = await program();
    const path = `/admin/nexus/schedules/${id}`;
    expect((await admin.post(`${path}/pause`)).body.status).toBe('paused');
    await runFrom(EIGHT);
    expect((await read(id)).run).toBeNull();
    await signInAgain();
    expect((await admin.post(`${path}/resume`)).body).toMatchObject({
      status: 'active',
      nextRunAt: '2027-01-04T07:00:00.000Z',
    });
    const changed = await admin.put(path, { ...both, level: 'patch', time: '08:30' });
    expect(changed.body).toMatchObject({ level: 'patch', time: '08:30' });
    expect((await admin.get('/admin/nexus/schedules')).body).toHaveLength(1);
    expect((await admin.delete(path)).status).toBe(204);
    expect((await admin.get('/admin/nexus/schedules')).body).toEqual([]);
  });

  it('forgets what was about to be deployed, but not what it created', async () => {
    const id = await program();
    await runFrom(EIGHT);
    await signInAgain();
    await admin.delete(`/admin/nexus/schedules/${id}`);
    await runFrom(NINE, 3);
    expect(deployments).toHaveLength(1);
    expect(await services.database.select().from(nexusRuns)).toMatchObject([
      { scheduleId: null, status: 'skipped', version: 'v1.5.0' },
    ]);
  });

  it('moves what is waiting to the new time', async () => {
    const id = await program();
    await runFrom(EIGHT);
    await signInAgain();
    await admin.put(`/admin/nexus/schedules/${id}`, { ...both, deployTime: '10:00' });
    expect((await read(id)).run).toMatchObject({ deployAt: '2026-12-28T09:00:00.000Z' });
    await runFrom(NINE);
    expect(deployments).toHaveLength(1);
    await runFrom('2026-12-28T09:00:00Z');
    expect(deployments).toHaveLength(2);
  });
});

describe('the rules of Nexus', () => {
  const rules = { avoidWeekends: true, avoidHours: true, closesAt: '20:00', opensAt: '08:00' };
  const friday = { ...both, date: '2027-01-01', time: '18:00', deployDay: 1 };
  const FRIDAY = '2027-01-01T17:00:00Z';
  const MONDAY = '2027-01-04T08:00:00.000Z';
  const save = async (changes: object = {}) => {
    await signInAgain();
    return admin.put('/admin/nexus/rules', { ...rules, ...changes });
  };

  it('start off, and only the superadmin changes them', async () => {
    const path = '/admin/nexus/rules';
    expect((await admin.get(path)).body).toEqual({
      ...rules,
      avoidWeekends: false,
      avoidHours: false,
    });
    expect((await save()).body).toEqual(rules);
    expect((await save({ avoidHours: false })).body).toEqual({ ...rules, avoidHours: false });
    expect((await save({ opensAt: '20:00' })).status).toBe(400);
    const lucia = await signIn(services, 'lucia');
    expect((await lucia.get(path)).status).toBe(403);
    expect((await lucia.put(path, rules)).status).toBe(403);
  });

  it('let a version wait for another day', async () => {
    const id = await program(friday);
    await runFrom(FRIDAY);
    expect((await read(id)).run).toMatchObject({ state: 'waiting', deployAt: MONDAY });
    await runFrom('2027-01-02T08:00:00Z');
    expect(deployments).toHaveLength(1);
    await runFrom(MONDAY);
    expect(deployments[0]).toMatchObject({ version: 'v1.5.0' });
  });

  it('move a deployment to the next moment they allow', async () => {
    await save();
    const id = await program({ ...friday, deployDay: 6 });
    expect((await read(id)).next).toEqual({
      createAt: '2027-01-01T17:00:00.000Z',
      deployAt: MONDAY,
      movedFrom: '2027-01-02T08:00:00.000Z',
      movedBy: 'weekend',
    });
    await runFrom(FRIDAY);
    expect((await read(id)).run).toMatchObject({ deployAt: MONDAY, movedBy: 'weekend' });
    await runFrom('2027-01-02T08:00:00Z');
    expect(deployments).toHaveLength(1);

    await save({ avoidWeekends: false });
    expect((await read(id)).run).toMatchObject({ deployAt: MONDAY });
    await runFrom(MONDAY);
    expect(deployments[0]).toMatchObject({ version: 'v1.5.0' });
  });

  it('change what still has to come', async () => {
    const id = await program({ ...friday, deployDay: 6 });
    await runFrom(FRIDAY);
    expect((await read(id)).run).toMatchObject({ deployAt: '2027-01-02T08:00:00.000Z' });
    await save();
    expect((await read(id)).run).toMatchObject({ deployAt: MONDAY });
    await save({ avoidWeekends: false });
    expect((await read(id)).run).toMatchObject({
      deployAt: '2027-01-02T08:00:00.000Z',
      movedFrom: null,
      movedBy: null,
    });
  });

  it('move what only deploys, too', async () => {
    await save();
    releases.unshift({ version: 'v1.5.0', prerelease: false });
    const id = await program({ ...deployOnly, date: '2027-01-02', time: '09:00', repeat: 'daily' });
    await runFrom('2027-01-02T08:00:00Z');
    expect((await read(id)).run).toMatchObject({ state: 'waiting', deployAt: MONDAY });
    await runFrom('2027-01-03T08:00:00Z');
    expect((await read(id)).runs).toMatchObject([{ state: 'replaced' }]);
    expect(deployments).toHaveLength(1);
    await runFrom(MONDAY, 3);
    expect(deployments).toHaveLength(2);
  });

  it('stop what is late because it was waiting for another one', async () => {
    await save();
    const id = await program({ ...both, date: '2026-12-29', deployTime: '19:58' });
    await runFrom('2026-12-29T07:00:00Z');
    deployments.unshift({
      id: 2,
      version: 'v1.4.0',
      conclusion: null,
      at: '2026-12-29T18:50:00Z',
    });
    await runFrom('2026-12-29T18:58:00Z', 5);
    expect((await read(id)).run).toMatchObject({
      state: 'waiting',
      deployAt: '2026-12-30T07:00:00.000Z',
      movedBy: 'hours',
    });
  });

  it('do not stop somebody who deploys now', async () => {
    await save();
    const id = await program(friday);
    await runFrom(FRIDAY);
    at('2027-01-02T22:00:00Z');
    expect((await decide(id, 'deploy')).body.run).toMatchObject({ state: 'deploying' });
  });

  it('deploy only the last version of those that wait', async () => {
    const id = await program({ ...friday, repeat: 'daily' });
    await runFrom(FRIDAY);
    changes = ['fix: Otra cosa'];
    answer();
    await runFrom('2027-01-02T17:00:00Z');
    changes = [];
    answer();
    await runFrom('2027-01-03T17:00:00Z');
    expect(await read(id)).toMatchObject({
      run: { state: 'waiting', version: 'v1.5.1' },
      runs: [{ state: 'looking' }, { state: 'replaced', version: 'v1.5.0' }],
    });
    const { run } = await read(id);
    expect((await admin.get(`/admin/nexus/schedules/runs/${run.id}`)).body.current).toBe(true);
    await runFrom(MONDAY);
    expect(deployments).toHaveLength(2);
    expect(deployments[0]).toMatchObject({ version: 'v1.5.1' });
  });

  it('tell the moments before they are saved', async () => {
    await save();
    const { body } = await admin.post('/admin/nexus/schedules/preview', {
      ...friday,
      deployDay: 3,
      deployTime: '21:00',
    });
    expect(body).toMatchObject({ deployAt: '2027-01-07T07:00:00.000Z', movedBy: 'hours' });
    expect((await admin.get('/admin/nexus/schedules')).body).toEqual([]);
  });
});

describe('the history of Nexus', () => {
  const history = async (path = '') => {
    await signInAgain();
    return (await admin.get(`/admin/nexus/history${path}`)).body;
  };
  const byHand = (id: number, version: string, at: string, conclusion = 'success') =>
    deployments.unshift({ id, version, conclusion, at });

  it('is only for the superadmin', async () => {
    const ana = await signIn(services, 'ana');
    expect((await ana.get('/admin/nexus/history')).status).toBe(403);
    expect((await ana.get('/admin/nexus/history/v1.4.0')).status).toBe(403);
    expect((await admin.get('/admin/nexus/history/v9.9.9')).status).toBe(404);
  });

  it('tells how each version was created and deployed', async () => {
    const id = await program();
    await runFrom(EIGHT);
    expect((await history()).entries).toMatchObject([
      {
        version: 'v1.5.0',
        state: 'pending',
        created: { kind: 'created', scheduled: true },
        deployed: null,
        planned: { at: '2026-12-28T08:00:00.000Z', scheduled: true },
      },
      {
        version: 'v1.4.0',
        state: 'installed',
        created: { scheduled: false },
        deployed: { scheduled: false, deploymentId: '1' },
      },
    ]);
    const { waiting } = await history('/v1.5.0');
    expect(waiting).toMatchObject({ scheduleId: id });

    await runFrom(NINE);
    expect((await history()).entries[0]).toMatchObject({ state: 'deploying' });
    await endDeployment('success');
    await runFrom('2026-12-28T08:05:00Z');
    expect(await history('/v1.5.0')).toMatchObject({
      state: 'installed',
      steps: [
        { kind: 'created', scheduled: true, author: null },
        { kind: 'deployed', scheduled: true, author: null, deploymentId: '2' },
      ],
      schedule: { id },
      waiting: null,
      installable: false,
      previous: 'v1.4.0',
    });

    const { entries } = await history();
    const run = (await read(id)).run.id;
    expect(entries.map(({ version }: { version: string }) => version)).toEqual([
      'v1.5.0',
      'v1.4.0',
    ]);
    await admin.delete(`/admin/nexus/schedules/${id}`);
    expect(await history('/v1.5.0')).toMatchObject({
      created: { scheduled: true },
      schedule: null,
    });
    expect((await admin.get(`/admin/nexus/schedules/runs/${run}`)).body).toMatchObject({
      run: { action: 'both', state: 'deployed' },
      schedule: null,
      current: false,
    });
    expect((await admin.get('/admin/nexus/schedules/runs/other')).status).toBe(404);
  });

  it('says that a schedule was brought forward by somebody', async () => {
    const id = await program();
    await runFrom(EIGHT);
    await decide(id, 'deploy');
    expect((await history('/v1.5.0')).steps).toMatchObject([
      { kind: 'created', scheduled: true, author: null },
      { kind: 'deploying', scheduled: false, author: 'root' },
    ]);
  });

  it('keeps the deployment that failed before repeating it', async () => {
    releases.unshift({ version: 'v1.5.0', prerelease: true });
    const id = await program(deployOnly);
    expect((await history()).entries[0]).toMatchObject({
      state: 'pending',
      planned: { at: '2026-12-28T07:00:00.000Z', runId: null },
    });
    await runFrom(EIGHT);
    await endDeployment('failure');
    await runFrom('2026-12-28T07:05:00Z');
    expect((await history()).entries[0]).toMatchObject({ state: 'failed', failure: {} });
    await decide(id, 'repeat');
    await endDeployment('success');
    expect((await history('/v1.5.0')).steps).toMatchObject([
      { kind: 'created', scheduled: false },
      { kind: 'failed', scheduled: true, author: null },
      { kind: 'deployed', scheduled: false, author: 'root' },
    ]);
  });

  it('tells what was replaced and what was taken back', async () => {
    releases = ['v1.7.0', 'v1.6.0', 'v1.5.0', 'v1.4.0'].map((version) => ({
      version,
      prerelease: true,
    }));
    byHand(2, 'v1.6.0', '2026-12-25T10:00:00Z');
    byHand(3, 'v1.7.0', '2026-12-26T10:00:00Z');
    byHand(4, 'v1.6.0', '2026-12-26T11:00:00Z');
    services.release.version = 'v1.6.0';
    expect((await history()).entries).toMatchObject([
      { version: 'v1.7.0', state: 'retired' },
      { version: 'v1.6.0', state: 'installed', deployed: { deploymentId: '2' } },
      { version: 'v1.5.0', state: 'replaced', deployed: null },
      { version: 'v1.4.0', state: 'deployed' },
    ]);
    expect((await history('/v1.7.0')).steps.at(-1)).toMatchObject({
      kind: 'returned',
      other: 'v1.6.0',
    });
    expect((await history('/v1.5.0')).steps.at(-1)).toMatchObject({
      kind: 'replaced',
      other: 'v1.6.0',
    });
    expect((await history('/v1.6.0')).steps).toHaveLength(3);
  });

  it('also tells what ended in no version', async () => {
    ci = 'failure';
    answer();
    const id = await program();
    await runFrom(EIGHT);
    changes = [];
    answer();
    await runFrom('2027-01-04T07:00:00Z');
    const { entries } = await history();
    expect(entries).toMatchObject([
      { version: null, action: 'both', state: 'unchanged', created: { scheduled: true } },
      { version: null, state: 'failed', failure: { reason: 'ciFailed' }, deployed: null },
      { version: 'v1.4.0' },
    ]);
    expect((await admin.get(`/admin/nexus/schedules/runs/${entries[0].id}`)).body).toMatchObject({
      schedule: { id },
      current: true,
    });
  });

  it('knows who did what before it was kept, from the audit', async () => {
    releases.unshift({ version: 'v1.5.0', prerelease: true });
    await admin.post('/admin/nexus/deployments', { version: 'v1.5.0' });
    await services.database.delete(nexusSteps);
    expect((await history('/v1.5.0')).steps.at(-1)).toMatchObject({
      kind: 'deploying',
      scheduled: false,
      author: 'root',
    });
  });

  it('does not say who created the versions of others', async () => {
    services.release.repository = 'lucia/nexus';
    const copy = `${API}/repos/lucia/nexus`;
    others = {
      [`GET ${copy}/installation`]: { id: 5 },
      [`GET ${copy}/actions/workflows/deploy.yml/runs`]: {
        workflow_runs: deployments.map(workflowRun),
      },
    };
    releases = [
      { version: 'v1.6.0', prerelease: true },
      { version: 'v1.5.0', prerelease: false },
      { version: 'v1.4.0', prerelease: false },
      { version: 'v1.3.0', prerelease: false },
    ];
    answer();
    expect(await history()).toMatchObject({
      official: false,
      entries: [
        { version: 'v1.5.0', created: { kind: 'published', scheduled: null } },
        { version: 'v1.4.0' },
      ],
    });
  });

  it('keeps who scheduled it and who decided about it', async () => {
    const id = await program();
    expect(await read(id)).toMatchObject({ username: 'root' });
    await runFrom(EIGHT);
    expect(await services.database.select().from(nexusSteps)).toEqual([]);
    const { run } = (await decide(id, 'deploy')).body;
    const step = {
      kind: 'deploy',
      version: 'v1.5.0',
      deploymentId: '2',
      runId: run.id,
      username: 'root',
    };
    expect(await services.database.select().from(nexusSteps)).toMatchObject([
      { ...step, userId: 'root-id' },
    ]);
    await services.database.delete(users).where(eq(users.id, 'root-id'));
    expect(await services.database.select().from(nexusSteps)).toMatchObject([
      { ...step, userId: null },
    ]);
  });

  it('waits for nobody once its schedule is deleted', async () => {
    sql = 'DROP TABLE `users`;';
    const id = await program();
    await runFrom(EIGHT);
    expect((await history()).entries[0]).toMatchObject({ state: 'review' });
    await admin.delete(`/admin/nexus/schedules/${id}`);
    expect((await history()).entries[0].state).not.toBe('review');
  });

  it('lasts for a year, except for the versions that it created', async () => {
    await program();
    await runFrom(EIGHT);
    const [run] = await services.database.select().from(nexusRuns);
    if (!run) throw new Error('Nothing ran');
    await services.database
      .insert(nexusRuns)
      .values({ ...run, id: 'old', scheduleId: null, attemptAt: null, createdVersionAt: null });
    await services.database.update(nexusRuns).set({ attemptAt: null });
    at('2028-01-01T00:00:00Z');
    await purgeNexusRuns(services);
    expect(await services.database.select().from(nexusRuns)).toMatchObject([{ id: run.id }]);
  });
});

describe('a version deployed by hand', () => {
  const launch = async () => {
    releases.unshift({ version: 'v1.5.0', prerelease: true });
    answer();
    const { status } = await admin.post('/admin/nexus/deployments', { version: 'v1.5.0' });
    expect(status).toBe(202);
    expect(await runNexusSchedules(services)).toBe(false);
  };
  const later = (minutes: number) => {
    clock.now = new Date(clock.now.getTime() + minutes * 60_000);
    return runNexusSchedules(services);
  };

  it('tells that it failed although nobody was looking', async () => {
    await launch();
    steps = [{ name: 'Publicar: Worker', status: 'completed', conclusion: 'failure' }];
    await endDeployment('failure');
    expect(await later(2)).toBe(true);
    expect(await later(2)).toBe(false);
    expect(outbox.map(({ subject }) => subject)).toEqual(['PRO · Ha fallado Nexus']);
    expect(outbox[0]?.text).toContain('Etapa: Publicar');
    expect(outbox[0]?.text).toContain('/nexus/deployments/2');
  });

  it('tells that it is installed', async () => {
    await launch();
    await endDeployment('success');
    await later(2);
    expect(outbox.map(({ subject }) => subject)).toEqual(['PRO · v1.5.0 de Nexus está en PRO']);
    expect(outbox[0]?.text).toContain('Antes: v1.4.0');
  });
});
