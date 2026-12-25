import { describe, expect, it } from 'vitest';
import { planMerges, planNumbers, tagOf } from '../src/domain/version-plan';
import { startsWithTag } from '../src/versions/tag-workflows';

describe('the number of a version', () => {
  it('follows the last stable tag', () => {
    expect(planNumbers(['v1.9.0', 'v1.10.0', 'v2.0.0-rc.1', 'latest'], '1.10.0')).toEqual({
      latest: 'v1.10.0',
      prepared: null,
      choices: { patch: '1.10.1', minor: '1.11.0', major: '2.0.0' },
    });
  });

  it('is the one in package.json when it is newer', () => {
    expect(planNumbers(['v1.9.0'], '1.10.0').prepared).toBe('1.10.0');
    expect(planNumbers([], '0.1.0')).toMatchObject({ latest: null, prepared: '0.1.0' });
    expect(planNumbers(['v1.9.0'], null).prepared).toBeNull();
  });

  it('is written as the tags before', () => {
    expect(tagOf('1.1.0', 'v1.0.0')).toBe('v1.1.0');
    expect(tagOf('1.1.0', '1.0.0')).toBe('1.1.0');
    expect(tagOf('1.1.0', null)).toBe('v1.1.0');
  });
});

it('plans no merge into the branch itself', () => {
  expect(planMerges('main', 'main', ['main', 'staging'])).toMatchObject([
    { from: 'main', into: 'staging' },
  ]);
});

it.each([
  ['on: push', true],
  ['on: [push, pull_request]', true],
  ['on:\n  push:\n    tags: ["v*"]', true],
  ['on:\n  push:\n    tags: "v*.*.*"', true],
  ['on:\n  push:\n    tags: ["v*", "!v1*"]', false],
  ['on:\n  push:\n    tags: ["v[0-9]+.[0-9]+.[0-9]+"]', true],
  ['on:\n  push:\n    tags: ["release/**"]', false],
  ['on:\n  push:\n    tags-ignore: ["v0*"]', true],
  ['on:\n  push:\n    branches: [main]', false],
  ['on:\n  push:\n    branches: [main]\n    tags: ["v*"]', true],
  ['on: workflow_dispatch', false],
  ['on: [', false],
])('knows whether %j starts with a tag', (content, starts) => {
  expect(startsWithTag(content, 'v1.2.0')).toBe(starts);
});
