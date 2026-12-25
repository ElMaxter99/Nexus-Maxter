import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { commitVersion, createTagObject, updateRefs } from '../src/providers/github-versions';
import { answerCalls, type Call, failure, type Reply } from './network';

const REPO = 'https://api.github.com/repos/demo/api';
const BRANCH = 'refs/heads/main';
let calls: Call[];
let replies: Record<string, Reply>;

const file = (value: object) => new Response(`${JSON.stringify(value, null, 2)}\n`);
const bodyOf = (key: string) =>
  JSON.parse(
    calls.find(({ method, url }) => `${method} ${url.split('?')[0]}` === key)?.body ?? 'null',
  );

beforeEach(() => {
  calls = [];
  replies = {
    [`GET ${REPO}/git/commits/head`]: { tree: { sha: 'tree' } },
    [`POST ${REPO}/git/trees`]: { sha: 'changed' },
    [`POST ${REPO}/git/commits`]: { sha: 'bumped' },
    [`GET ${REPO}`]: { node_id: 'R_1' },
    'POST https://api.github.com/graphql': { data: { updateRefs: { clientMutationId: null } } },
  };
  answerCalls(calls, replies);
});

afterEach(() => vi.unstubAllGlobals());

it('changes only the number in package.json and its lock', async () => {
  replies[`GET ${REPO}/contents/package.json`] = file({ name: 'api', version: '1.0.0', main: 'x' });
  replies[`GET ${REPO}/contents/package-lock.json`] = file({
    name: 'api',
    version: '1.0.0',
    packages: { '': { name: 'api', version: '1.0.0' }, 'node_modules/a': { version: '1.0.0' } },
  });
  const commit = await commitVersion('token', 'demo/api', {
    parent: 'head',
    version: '1.1.0',
    message: 'Subir',
  });

  expect(commit).toBe('bumped');
  const [manifest, lock] = bodyOf(`POST ${REPO}/git/trees`).tree;
  expect(manifest.content).toBe('{\n  "name": "api",\n  "version": "1.1.0",\n  "main": "x"\n}\n');
  expect(JSON.parse(lock.content)).toEqual({
    name: 'api',
    version: '1.1.0',
    packages: { '': { name: 'api', version: '1.1.0' }, 'node_modules/a': { version: '1.0.0' } },
  });
  expect(bodyOf(`POST ${REPO}/git/commits`)).toMatchObject({ message: 'Subir', parents: ['head'] });
});

it('changes a package of a workspace in the lock they share', async () => {
  replies[`GET ${REPO}/contents/web/package.json`] = file({ name: 'web', version: '1.0.0' });
  replies[`GET ${REPO}/contents/web/package-lock.json`] = failure(404);
  replies[`GET ${REPO}/contents/package-lock.json`] = file({
    version: '3.0.0',
    packages: { '': { version: '3.0.0' }, web: { version: '1.0.0' } },
  });
  await commitVersion('token', 'demo/api', {
    parent: 'head',
    version: '1.1.0',
    message: 'Subir',
    directory: 'web',
  });

  const { tree } = bodyOf(`POST ${REPO}/git/trees`);
  expect(tree.map(({ path }: { path: string }) => path)).toEqual([
    'web/package.json',
    'package-lock.json',
  ]);
  expect(JSON.parse(tree[1].content)).toEqual({
    version: '3.0.0',
    packages: { '': { version: '3.0.0' }, web: { version: '1.1.0' } },
  });
});

it('writes an annotated tag', async () => {
  replies[`POST ${REPO}/git/tags`] = { sha: 'tag' };
  const tag = { tag: 'v1.1.0', message: 'Version 1.1.0', commit: 'bumped' };
  expect(await createTagObject('token', 'demo/api', tag)).toBe('tag');
  expect(bodyOf(`POST ${REPO}/git/tags`)).toEqual({
    tag: 'v1.1.0',
    message: 'Version 1.1.0',
    object: 'bumped',
    type: 'commit',
  });
});

it('moves branches and tags in a single request', async () => {
  const moved = await updateRefs('token', 'demo/api', [
    { name: BRANCH, before: 'head', after: 'bumped' },
    { name: 'refs/tags/v1.1.0', before: null, after: 'tag' },
  ]);

  expect(moved).toBe(true);
  expect(bodyOf('POST https://api.github.com/graphql').variables.input).toEqual({
    repositoryId: 'R_1',
    refUpdates: [
      { name: BRANCH, beforeOid: 'head', afterOid: 'bumped' },
      { name: 'refs/tags/v1.1.0', beforeOid: '0'.repeat(40), afterOid: 'tag' },
    ],
  });
});

it('tells when GitHub refuses to move them', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  replies['POST https://api.github.com/graphql'] = {
    data: { updateRefs: null },
    errors: [{ type: 'UNPROCESSABLE', message: 'Reference update failed' }],
  };
  const update = { name: BRANCH, before: 'head', after: 'bumped' };
  expect(await updateRefs('token', 'demo/api', [update])).toBe(false);
});
