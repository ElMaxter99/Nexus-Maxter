import { describe, expect, it } from 'vitest';
import { deploymentState, publicationState } from '../src/domain/pending';

describe('deploymentState', () => {
  it.each([
    [null, null, { kind: 'neverDeployed' }],
    ['a1', null, { kind: 'unknown' }],
    ['a1', { status: 'identical', aheadBy: 0 }, { kind: 'upToDate' }],
    ['a1', { status: 'ahead', aheadBy: 4 }, { kind: 'pending', commits: 4 }],
    ['a1', { status: 'behind', aheadBy: 0 }, { kind: 'newerThanBranch' }],
    ['a1', { status: 'diverged', aheadBy: 2 }, { kind: 'diverged', commits: 2 }],
  ] as const)('%s compared as %o gives %o', (commit, comparison, expected) => {
    expect(deploymentState(commit, comparison)).toEqual(expected);
  });
});

describe('publicationState', () => {
  it.each([
    [null, '1.0.0', 0, { kind: 'unknown' }],
    ['latest', '1.0.0', 0, { kind: 'unknown' }],
    ['1.0.0', null, null, { kind: 'neverPublished' }],
    ['1.10.0', '1.9.0', 3, { kind: 'readyToPublish', version: '1.10.0' }],
    ['2.0.0-beta.1', '2.0.0', 0, { kind: 'newerThanRepository', version: '2.0.0' }],
    ['1.0.0', '1.0.0', 0, { kind: 'upToDate' }],
    ['1.0.0', '1.0.0', 3, { kind: 'needsNewVersion', commits: 3 }],
    ['1.0.0', '1.0.0', null, { kind: 'unknown' }],
  ] as const)('%s against %s with %s commits', (repository, published, commits, expected) => {
    expect(publicationState({ repository, published, commitsSincePublished: commits })).toEqual(
      expected,
    );
  });
});
