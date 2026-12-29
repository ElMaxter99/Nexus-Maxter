import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { nexusSteps } from '../src/db/schema';
import { saveIntegration } from '../src/integrations/settings';
import { runAwaitedNexus } from '../src/nexus/awaited';
import { installedMigrations } from '../src/nexus/releases';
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
const AWAITED = '/admin/nexus/versions/awaited';
const request = { version: 'v1.5.0', commit: HEAD, deploy: true };

let services: Services;
let clock: { now: Date };
let admin: Browser;
let calls: Call[];
let outbox: Mail[];
let head: string;
let ci: string | null;
let releases: string[];
let deploying: boolean;
let others: Record<string, Reply>;

function answer() {
  answerCalls(calls, {
    [`GET ${REPO}/installation`]: { id: 5 },
    [`POST ${API}/app/installations/5/access_tokens`]: { token: 'ghs_demo' },
    [`GET ${REPO}/actions/workflows/deploy.yml/runs`]: () => ({
      workflow_runs: deploying
        ? [
            {
              id: 8,
              path: '.github/workflows/deploy.yml',
              display_title: 'Desplegar Nexus v1.4.1',
              status: 'in_progress',
              conclusion: null,
              html_url: 'https://github.com/runs/8',
              created_at: clock.now.toISOString(),
              updated_at: clock.now.toISOString(),
            },
          ]
        : [],
    }),
    [`POST ${REPO}/actions/workflows/deploy.yml/dispatches`]: { workflow_run_id: 9 },
    [`GET ${REPO}/releases`]: () =>
      releases.map((tag_name) => ({
        tag_name,
        draft: false,
        prerelease: false,
        published_at: '2026-12-24T10:00:00Z',
      })),
    [`GET ${REPO}/branches/master`]: () => ({ commit: { sha: head } }),
    [`GET ${REPO}/contents/package.json`]: () =>
      new Response('{\n  "name": "nexus",\n  "version": "1.4.0"\n}\n'),
    [`GET ${REPO}/contents/package-lock.json`]: failure(404),
    [`GET ${REPO}/contents/CHANGELOG.md`]: failure(404),
    [`GET ${REPO}/actions/workflows/ci.yml/runs`]: () => ({
      workflow_runs: [{ status: ci ? 'completed' : 'in_progress', conclusion: ci }],
    }),
    [`GET ${REPO}/git/matching-refs/tags/v`]: () =>
      releases.map((version) => ({ ref: `refs/tags/${version}` })),
    [`GET ${REPO}/compare/v1.4.0...${HEAD}`]: {
      total_commits: 1,
      commits: [{ sha: 'c1', commit: { message: 'feat: Nada que esperar' }, parents: [] }],
    },
    [`GET ${REPO}/contents/api/migrations/meta/_journal.json`]: {
      entries: installedMigrations.map((tag) => ({ tag })),
    },
    [`GET ${REPO}/git/commits/${HEAD}`]: { tree: { sha: 'tree' } },
    [`POST ${REPO}/git/trees`]: { sha: 'new-tree' },
    [`POST ${REPO}/git/commits`]: { sha: 'b'.repeat(40) },
    [`GET ${REPO}`]: { node_id: 'R_1' },
    [`POST ${REPO}/releases`]: { id: 77 },
    [`POST ${API}/graphql`]: { data: { updateRefs: { clientMutationId: null } } },
    [`PATCH ${REPO}/releases/77`]: () => {
      releases.unshift('v1.5.0');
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
  answerCalls([], {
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
  head = HEAD;
  ci = null;
  releases = ['v1.4.0'];
  deploying = false;
  others = {};
  answer();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const pass = (minutes = 1) => {
  clock.now = new Date(clock.now.getTime() + minutes * 60_000);
  return runAwaitedNexus(services);
};
const read = async () => (await admin.get(AWAITED)).body;
const isCreated = () => releases.includes('v1.5.0');
const launches = () => calls.filter(({ url }) => url.endsWith('/dispatches')).length;

describe('a version of Nexus that waits for its CI', () => {
  beforeEach(async () => {
    const { status, body } = await admin.post(AWAITED, request);
    expect(status).toBe(200);
    expect(body).toMatchObject({ version: 'v1.5.0', deploy: true, status: 'waiting' });
  });

  it('is created and deployed once it passes', async () => {
    await pass();
    await pass();
    expect(isCreated()).toBe(false);
    ci = 'success';
    await pass();
    expect(isCreated()).toBe(true);
    expect(launches()).toBe(1);
    expect(await read()).toMatchObject({ status: 'created', deploymentId: '9' });
    const steps = await services.database.select().from(nexusSteps);
    expect(steps.map(({ kind, username }) => [kind, username])).toEqual([
      ['create', 'root'],
      ['deploy', 'root'],
    ]);
    await pass();
    expect(launches()).toBe(1);
  });

  it('is only created when that is what was asked', async () => {
    await admin.post(AWAITED, { ...request, deploy: false });
    ci = 'success';
    await pass();
    expect(isCreated()).toBe(true);
    expect(launches()).toBe(0);
    expect(await read()).toMatchObject({ status: 'created', deploymentId: null });
  });

  it('is not created when the CI fails, and tells it once', async () => {
    ci = 'failure';
    await pass();
    await pass();
    expect(await read()).toMatchObject({ status: 'failed', reason: 'ciFailed' });
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.subject).toBe('No se ha creado v1.5.0 de Nexus');
    ci = 'success';
    await pass();
    expect(isCreated()).toBe(false);
  });

  it('is not created when the CI is cut', async () => {
    ci = 'cancelled';
    await pass();
    expect(await read()).toMatchObject({ status: 'failed', reason: 'ciFailed' });
  });

  it('is not created when master moves', async () => {
    head = 'd'.repeat(40);
    ci = 'cancelled';
    await pass();
    expect(await read()).toMatchObject({ status: 'failed', reason: 'moved' });
    expect(isCreated()).toBe(false);
  });

  it('can be called off', async () => {
    expect((await admin.delete(AWAITED)).status).toBe(204);
    ci = 'success';
    await pass();
    expect(isCreated()).toBe(false);
    expect(await read()).toBeNull();
    expect(outbox).toHaveLength(0);
  });

  it('waits for the deployment that is running', async () => {
    ci = 'success';
    deploying = true;
    await pass();
    expect(isCreated()).toBe(false);
    deploying = false;
    await pass();
    expect(launches()).toBe(1);
  });

  it('keeps trying while GitHub does not answer', async () => {
    ci = 'success';
    others = { [`GET ${REPO}/branches/master`]: failure(500) };
    answer();
    await pass();
    expect(await read()).toMatchObject({ status: 'waiting' });
    others = {};
    answer();
    await pass();
    expect(isCreated()).toBe(true);
  });

  it('tells when it is created but not deployed', async () => {
    ci = 'success';
    others = { [`POST ${REPO}/actions/workflows/deploy.yml/dispatches`]: failure(500) };
    answer();
    await pass();
    expect(await read()).toMatchObject({ status: 'created', reason: 'unavailable' });
    expect(outbox[0]?.subject).toBe('PRO · No se ha desplegado Nexus');
  });

  it('is deployed although Nexus stopped after creating it', async () => {
    ci = 'success';
    others = {
      [`PATCH ${REPO}/releases/77`]: () => {
        releases.unshift('v1.5.0');
        head = 'b'.repeat(40);
        throw new Error('Stopped');
      },
    };
    answer();
    await pass();
    expect(launches()).toBe(0);
    await pass(6);
    expect(launches()).toBe(1);
    expect(await read()).toMatchObject({ status: 'created', deploymentId: '9' });
  });

  it('does not wait forever', async () => {
    await pass(25 * 60);
    clock.now = new Date(clock.now.getTime() - 25 * 60 * 60_000);
    expect(await read()).toMatchObject({ status: 'failed', reason: 'ciRunning' });
  });
});

describe('waiting for the CI of Nexus', () => {
  it('needs a version that could be created', async () => {
    expect((await admin.post(AWAITED, { ...request, commit: 'd'.repeat(40) })).body.code).toBe(
      'repositoryChanged',
    );
    expect((await admin.post(AWAITED, { ...request, version: 'v9.0.0' })).body.code).toBe(
      'checksFailed',
    );
    ci = 'failure';
    expect((await admin.post(AWAITED, request)).body.code).toBe('checksFailed');
    expect(await read()).toBeNull();
  });

  it('is only for the superadmin', async () => {
    const ana = await signIn(services, 'ana');
    expect((await ana.post(AWAITED, request)).status).toBe(403);
    expect((await ana.get(AWAITED)).status).toBe(403);
  });
});
