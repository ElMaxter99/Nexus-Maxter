import { describe, expect, it } from 'vitest';
import { type DeploymentFacts, evaluate, withRules } from '../src/domain/rules';

const ready: DeploymentFacts = {
  ci: 'passed',
  workedInPre: true,
  inProgress: false,
  version: 'available',
  serverOffline: false,
  retired: false,
};
const none = { requireCi: false, requirePre: false, requireIdle: false };
const all = withRules({ requireCi: true, requirePre: true, requireIdle: true }, []);

describe('evaluate', () => {
  it.each([
    [{}, { kind: 'allowed' }],
    [{ ci: 'failed' }, { kind: 'blocked', blockers: ['ciFailed'] }],
    [{ ci: 'none' }, { kind: 'allowed' }],
    [{ version: 'missing' }, { kind: 'blocked', blockers: ['versionUnavailable'] }],
    [
      { ci: 'unknown', version: 'unknown' },
      { kind: 'waiting', blockers: ['unavailable'] },
    ],
    [{ serverOffline: true }, { kind: 'waiting', blockers: ['serverOffline'] }],
    [{ ci: 'running' }, { kind: 'waiting', blockers: ['ciRunning'] }],
    [{ ci: 'unknown' }, { kind: 'waiting', blockers: ['unavailable'] }],
    [{ inProgress: true }, { kind: 'waiting', blockers: ['deploymentInProgress'] }],
    [{ workedInPre: false }, { kind: 'blocked', blockers: ['preNotDeployed'] }],
    [
      { workedInPre: false, inProgress: true },
      { kind: 'blocked', blockers: ['preNotDeployed', 'deploymentInProgress'] },
    ],
  ] as const)('with %o gives %o', (facts, expected) => {
    expect(evaluate('pro', all, { ...ready, ...facts })).toEqual(expected);
  });

  it('ignores what nobody asked for', () => {
    const facts = { ...ready, ci: 'failed', workedInPre: false, inProgress: true } as const;
    expect(evaluate('pro', withRules(none, []), facts)).toEqual({ kind: 'allowed' });
  });

  it('keeps the PRE rule for PRO', () => {
    expect(evaluate('pre', all, { ...ready, workedInPre: false })).toEqual({ kind: 'allowed' });
  });
});

it('adds the project rules to the conditions of a schedule', () => {
  expect(withRules(none, ['ciPassed', 'proAfterPre'])).toEqual({
    requireCi: true,
    requirePre: true,
    requireIdle: false,
  });
});
