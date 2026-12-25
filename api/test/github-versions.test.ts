import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  commitVersion,
  createTagObject,
  updateRefs,
  withLockVersion,
  withVersion,
} from '../src/providers/github-versions';
import { answerCalls, type Call } from './network';

const REPOSITORY = 'https://api.github.com/repos/demo/web';
const manifest = '{\n  "name": "web",\n  "version": "1.2.0",\n  "private": true\n}\n';
const lock = `{
  "name": "web",
  "version": "1.2.0",
  "lockfileVersion": 3,
  "packages": {
    "": {
      "name": "web",
      "version": "1.2.0"
    },
    "node_modules/semver": {
      "version": "1.2.0"
    }
  }
}
`;

let calls: Call[];
beforeEach(() => {
  calls = [];
});
afterEach(() => vi.unstubAllGlobals());

const sent = (url: string) => JSON.parse(calls.find((call) => call.url === url)?.body ?? '');

describe('the number of a version', () => {
  it('changes without touching the rest of the files', () => {
    expect(withVersion(manifest, '1.3.0')).toBe(manifest.replace('1.2.0', '1.3.0'));
    const changed = withLockVersion(lock, '1.3.0');
    expect(changed.match(/1\.3\.0/g)).toHaveLength(2);
    expect(JSON.parse(changed).packages['node_modules/semver'].version).toBe('1.2.0');
  });

  it('goes in a commit that no branch has yet', async () => {
    answerCalls(calls, {
      [`GET ${REPOSITORY}/contents/apps/web/package.json`]: () => new Response(manifest),
      [`GET ${REPOSITORY}/contents/apps/web/package-lock.json`]: new Response('', { status: 404 }),
      [`GET ${REPOSITORY}/git/commits/abc`]: { tree: { sha: 'tree' } },
      [`POST ${REPOSITORY}/git/trees`]: { sha: 'tree2' },
      [`POST ${REPOSITORY}/git/commits`]: { sha: 'def' },
    });
    const version = { parent: 'abc', version: '1.3.0', message: 'Versión 1.3.0' };
    expect(await commitVersion('token', 'demo/web', { ...version, directory: 'apps/web' })).toBe(
      'def',
    );
    expect(sent(`${REPOSITORY}/git/trees`)).toEqual({
      base_tree: 'tree',
      tree: [
        {
          path: 'apps/web/package.json',
          mode: '100644',
          type: 'blob',
          content: withVersion(manifest, '1.3.0'),
        },
      ],
    });
    expect(sent(`${REPOSITORY}/git/commits`)).toEqual({
      message: 'Versión 1.3.0',
      tree: 'tree2',
      parents: ['abc'],
    });
  });

  it('can have an annotated tag', async () => {
    answerCalls(calls, { [`POST ${REPOSITORY}/git/tags`]: { sha: 'tag' } });
    const tag = { tag: 'v1.3.0', message: 'Versión 1.3.0', commit: 'def' };
    expect(await createTagObject('token', 'demo/web', tag)).toBe('tag');
  });
});

describe('branches and tags', () => {
  const updates = [
    { name: 'refs/heads/main', before: 'abc', after: 'def' },
    { name: 'refs/tags/v1.3.0', before: null, after: 'def' },
  ];

  it('move together, only from where they were', async () => {
    answerCalls(calls, {
      [`GET ${REPOSITORY}`]: { node_id: 'R_1' },
      'POST https://api.github.com/graphql': { data: { updateRefs: { clientMutationId: null } } },
    });
    expect(await updateRefs('token', 'demo/web', updates)).toBe(true);
    expect(sent('https://api.github.com/graphql').variables.input).toEqual({
      repositoryId: 'R_1',
      refUpdates: [
        { name: 'refs/heads/main', beforeOid: 'abc', afterOid: 'def', force: false },
        { name: 'refs/tags/v1.3.0', beforeOid: '0'.repeat(40), afterOid: 'def', force: false },
      ],
    });
  });

  it('stay as they were when GitHub refuses one of them', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    answerCalls(calls, {
      [`GET ${REPOSITORY}`]: { node_id: 'R_1' },
      'POST https://api.github.com/graphql': { errors: [{ message: 'Reference is stale' }] },
    });
    expect(await updateRefs('token', 'demo/web', updates)).toBe(false);
  });
});
