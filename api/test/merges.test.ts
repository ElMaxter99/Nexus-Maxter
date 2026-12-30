import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { activity, components, environments, operations } from '../src/db/schema';
import type { Services } from '../src/services';
import type { gitRepository } from './git-repository';
import { answerCalls, type Call, failure, type Reply } from './network';
import { type Browser, createTestServices, signIn } from './support';
import { REPO, seedVersionedApi } from './versioned-api';

const WORKFLOW = '.github/workflows/deploy-pre.yml';

let services: Services;
let clock: { now: Date };
let ana: Browser;
let calls: Call[];
let others: Record<string, Reply>;
let git: ReturnType<typeof gitRepository>;

const text = (words: string) => `${words.split(' ').join('\n')}\n`;
const compare = (branch = 'feature/zonas') =>
  ana.post('/components/api/merges/compare', { branch });
const rehearse = ({ head, base }: { head: string; base: string }) =>
  ana.post('/components/api/merges/rehearsal', { head, base });
const tips = () => ({
  branch: 'feature/zonas',
  head: git.heads['feature/zonas'] ?? '',
  base: git.heads.staging ?? '',
});
const merge = (changes: object = {}) =>
  ana.post('/components/api/merges', { ...tips(), ...changes });
const writes = () =>
  calls.filter(({ method, url }) => method !== 'GET' && !/graphql|access_tokens/.test(url));

beforeEach(async () => {
  ({ services, clock } = await createTestServices(await createTestDatabase()));
  ana = await signIn(services, 'ana');
  git = await seedVersionedApi(services);
  git.files[WORKFLOW] = 'on:\n  push:\n    branches: [staging]\n';
  const start = git.add('Base', [git.heads.main ?? ''], undefined, { 'app.ts': text('a b c d') });
  git.heads.staging = git.add('Avisos', [start], undefined, { 'app.ts': text('A b c d') });
  git.heads['feature/zonas'] = git.add('Zonas', [start], undefined, { 'app.ts': text('a b c D') });
  calls = [];
  const head = git.heads['feature/zonas'];
  others = {
    'POST https://api.github.com/app/installations/1/access_tokens': { token: 'ghs_demo' },
    [`GET ${REPO}/actions/runs`]: { workflow_runs: [] },
    [`GET ${REPO}/commits/${head}/check-runs`]: { check_runs: [] },
    [`GET ${REPO}/commits/${head}/status`]: { state: 'pending', total_count: 0 },
  };
  answerCalls(calls, git.replies(others));
});

afterEach(() => vi.unstubAllGlobals());

describe('choosing a branch', () => {
  it('lists the others, the most recent first', async () => {
    git.heads['nexus/v1.3.0-1234'] = git.heads.main ?? '';
    const { body } = await ana.get('/components/api/branches');
    expect(body.into).toBe('staging');
    expect(body.branches.map(({ name }: { name: string }) => name)).toEqual([
      'feature/zonas',
      'develop',
      'main',
    ]);
    expect(body.branches[0]).toMatchObject({ title: 'Zonas' });
  });

  it('needs PRE to have one', async () => {
    await services.database.update(environments).set({ branch: null });
    expect((await ana.get('/components/api/branches')).body).toEqual({
      code: 'notSupported',
      reason: 'branch',
    });
  });

  it('belongs to its owner', async () => {
    const luis = await signIn(services, 'luis');
    expect((await luis.get('/components/api/branches')).status).toBe(404);
    expect((await luis.post('/components/api/merges', tips())).status).toBe(404);
  });
});

describe('simulating', () => {
  it('tells what would go in', async () => {
    const { head, base } = tips();
    const { body } = await compare();
    expect(body).toMatchObject({ into: 'staging', head, base, count: 1 });
    expect(body.commits).toMatchObject([{ commit: head, title: 'Zonas' }]);
    expect((await compare('main')).body).toMatchObject({ count: 0, commits: [] });
    expect((await compare('gone')).body).toEqual({ code: 'notSupported', reason: 'branch' });
  });

  it('writes nothing in the repository', async () => {
    const before = structuredClone(git.heads);
    const { body } = await compare();
    expect((await rehearse(body)).body).toEqual({ conflicts: [], changedFiles: 2 });
    await ana.post('/components/api/merges/checks', { head: body.head });
    expect(writes()).toEqual([]);
    expect(git.heads).toEqual(before);
  });

  it('names the files that collide', async () => {
    const [parent = ''] = git.commits[tips().head]?.parents ?? [];
    git.heads['feature/zonas'] = git.add('Zonas', [parent], undefined, {
      'app.ts': text('X b c d'),
    });
    expect((await rehearse(tips())).body.conflicts).toEqual(['app.ts']);
  });

  it('does not stumble on what was already merged in both directions', async () => {
    const { head, base } = tips();
    const both = { 'app.ts': text('A b c D') };
    git.heads.staging = git.add('Mezcla', [base, head], undefined, both);
    git.heads['feature/zonas'] = git.add('Al día', [head, base], undefined, {
      'app.ts': text('Z b c D'),
    });
    expect((await rehearse(tips())).body.conflicts).toEqual([]);
  });

  it('tells how the CI of the branch went and what PRE is doing', async () => {
    const check = () => ana.post('/components/api/merges/checks', { head: tips().head });
    expect((await check()).body).toEqual({
      ci: { status: 'none', jobs: 0, failedJobs: 0, seconds: null },
      deploying: null,
    });
    const run = {
      id: 7,
      path: '.github/workflows/ci.yml',
      event: 'push',
      display_title: 'Zonas',
      head_branch: 'feature/zonas',
      head_sha: tips().head,
      status: 'completed',
      conclusion: 'success',
      run_started_at: '2026-12-25T16:00:00Z',
      updated_at: '2026-12-25T16:03:20Z',
      html_url: 'https://github.com/demo/api/actions/runs/7',
    };
    others[`GET ${REPO}/actions/runs`] = { workflow_runs: [run] };
    expect((await check()).body.ci).toMatchObject({ status: 'passed', seconds: 200 });

    others[`GET ${REPO}/actions/runs`] = { workflow_runs: [{ ...run, conclusion: 'failure' }] };
    const job = { id: 1, run_id: 7, name: 'Pruebas', status: 'completed', conclusion: 'success' };
    others[`GET ${REPO}/actions/runs/7/jobs`] = {
      jobs: [job, { ...job, id: 2, conclusion: 'failure' }],
    };
    expect((await check()).body.ci).toMatchObject({ status: 'failed', jobs: 2, failedJobs: 1 });

    others[`GET ${REPO}/actions/runs`] = failure(500);
    expect((await check()).body.ci).toMatchObject({ status: 'unknown' });
  });
});

describe('merging', () => {
  it('merges what was simulated and follows the deployment that GitHub starts', async () => {
    const { head, base } = tips();
    const { body } = await merge();
    expect(body).toMatchObject({ status: 'merged', commit: git.heads.staging, isQueued: false });
    expect(git.commits[body.commit]).toMatchObject({
      message: 'Mezclar feature/zonas en staging',
      parents: [base, head],
    });
    const [entry] = await services.database.select().from(activity);
    expect(entry?.summary).toBe('Mezclar feature/zonas en staging de Tienda · API');

    others[`GET ${REPO}/actions/workflows/deploy-pre.yml/runs`] = {
      workflow_runs: [
        {
          id: 91,
          status: 'completed',
          conclusion: 'success',
          run_attempt: 1,
          event: 'push',
          head_branch: 'staging',
          head_sha: body.commit,
          display_title: 'Mezclar',
          created_at: '2026-12-25T16:00:00Z',
          html_url: 'https://github.com/demo/api/actions/runs/91',
        },
      ],
    };
    others[`GET ${REPO}/actions/runs/91`] = {
      id: 91,
      status: 'in_progress',
      conclusion: null,
      run_attempt: 1,
      created_at: '2026-12-25T16:00:00Z',
      html_url: 'https://github.com/demo/api/actions/runs/91',
    };
    others[`GET ${REPO}/actions/runs/91/jobs`] = { jobs: [] };
    others[`GET ${REPO}/actions/runs/91/attempts/1/jobs`] = { jobs: [] };
    clock.now = new Date(clock.now.getTime() + 5_000);
    await ana.get(`/operations/${body.operationId}`);
    const [operation] = await services.database.select().from(operations);
    expect(operation).toMatchObject({ externalId: '91', environment: 'pre', commit: body.commit });
  });

  it('leaves everything as it was if a branch has moved since', async () => {
    const before = tips();
    git.heads.staging = git.add('Otra', [before.base]);
    expect((await merge({ base: before.base })).body).toEqual({
      status: 'moved',
      branch: 'staging',
    });
    git.heads['feature/zonas'] = git.add('Más', [before.head]);
    expect((await merge({ head: before.head })).body).toEqual({
      status: 'moved',
      branch: 'feature/zonas',
    });
    expect(writes()).toEqual([]);
  });

  it('tells why GitHub refuses', async () => {
    git.state.isProtected = true;
    expect((await merge()).body).toEqual({ status: 'protected' });
    git.state.conflicts = true;
    expect((await merge()).body).toEqual({ status: 'conflict' });
    others[`POST ${REPO}/merges`] = failure(403, {
      message: 'Resource not accessible by integration',
    });
    expect((await merge()).body).toEqual({ code: 'providerRejected', reason: 'permissions' });
    expect(await services.database.select().from(operations)).toEqual([]);
    expect(await services.database.select().from(activity)).toEqual([]);
  });

  it('waits its turn when PRE is already deploying', async () => {
    const first = (await merge()).body;
    git.heads['feature/zonas'] = git.add('Más', [tips().head]);
    const { body } = await merge();
    expect(body).toMatchObject({ status: 'merged', operationId: null, isQueued: true });
    const { body: checked } = await ana.post('/components/api/merges/checks', {
      head: first.commit,
    });
    expect(checked.deploying).toEqual({ version: null, commit: first.commit });
  });

  it('starts the workflow by itself when the branch does not', async () => {
    git.files[WORKFLOW] = 'on:\n  workflow_dispatch:\n    inputs: { ref: {} }\n';
    await services.database.update(environments).set({ workflowInput: 'ref' });
    await services.database.update(components).set({ target: 'mobile' });
    others[`POST ${REPO}/actions/workflows/deploy-pre.yml/dispatches`] = {
      workflow_run_id: 92,
      html_url: 'https://github.com/demo/api/actions/runs/92',
    };
    const start = git.replies(others);
    const commit = /\/commits\/([^/?]+)$/;
    answerCalls(
      calls,
      new Proxy(others, {
        get: (_, key: string) => {
          const [, sha = ''] = commit.exec(key) ?? [];
          if (!sha) return start[key];
          const { message } = git.commits[sha] ?? {};
          return message ? { sha, commit: { message } } : failure(404);
        },
      }),
    );
    const { body } = await merge();
    expect(body).toMatchObject({ status: 'merged', operationId: expect.any(String) });
  });
});
