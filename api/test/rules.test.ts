import { describe, expect, it } from 'vitest';
import { type DeploymentFacts, evaluate, withRules } from '../src/domain/rules';

const thursday = new Date('2026-12-24T02:00:00Z');
const saturday = new Date('2026-12-26T02:00:00Z');
const ready: DeploymentFacts = {
  ci: 'passed',
  workedInPre: true,
  inProgress: false,
  version: 'available',
  serverOffline: false,
  retired: false,
};
const none = { requireCi: false, requirePre: false, requireIdle: false };
const all = withRules({ requireCi: true, requirePre: true, requireIdle: true }, [
  'noProOnWeekends',
]);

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
    expect(evaluate('pro', all, { ...ready, ...facts }, thursday)).toEqual(expected);
  });

  it('ignores what nobody asked for', () => {
    const facts = { ...ready, ci: 'failed', workedInPre: false, inProgress: true } as const;
    expect(evaluate('pro', withRules(none, []), facts, saturday)).toEqual({ kind: 'allowed' });
  });

  it('keeps the weekend and PRE rules for PRO', () => {
    const facts = { ...ready, workedInPre: false };
    expect(evaluate('pre', all, facts, saturday)).toEqual({ kind: 'allowed' });
    expect(evaluate('pro', all, ready, saturday)).toEqual({
      kind: 'blocked',
      blockers: ['weekend'],
    });
  });

  it('counts the weekend in local time', () => {
    const fridayNightInUtc = new Date('2026-12-25T23:30:00Z');
    expect(evaluate('pro', all, ready, fridayNightInUtc).kind).toBe('blocked');
  });
});

it('adds the project rules to the conditions of a schedule', () => {
  expect(withRules(none, ['ciPassed', 'proAfterPre'])).toEqual({
    requireCi: true,
    requirePre: true,
    requireIdle: false,
    avoidWeekends: false,
  });
});
