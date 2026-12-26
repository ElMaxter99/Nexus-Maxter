import type { environmentNames } from '../db/schema';
import { isWeekend } from './calendar';

export const ruleKinds = ['ciPassed', 'proAfterPre', 'noProOnWeekends'] as const;
export const blockers = [
  'ciFailed',
  'ciRunning',
  'preNotDeployed',
  'deploymentInProgress',
  'versionUnavailable',
  'serverOffline',
  'notSupported',
  'weekend',
  'missed',
  'unavailable',
  'retired',
] as const;
export const runReasons = [
  ...blockers,
  'conflict',
  'taken',
  'protected',
  'tagWorkflow',
  'preFailed',
] as const;

export type RuleKind = (typeof ruleKinds)[number];
export type Blocker = (typeof blockers)[number];
export type RunReason = (typeof runReasons)[number];
export type EnvironmentName = (typeof environmentNames)[number];

export type Conditions = {
  requireCi: boolean;
  requirePre: boolean;
  requireIdle: boolean;
  avoidWeekends: boolean;
};

export type DeploymentFacts = {
  ci: 'passed' | 'failed' | 'running' | 'none' | 'unknown';
  workedInPre: boolean;
  inProgress: boolean;
  version: 'available' | 'missing' | 'unknown';
  serverOffline: boolean;
  retired: boolean;
};

export type Verdict =
  | { kind: 'allowed' }
  | { kind: 'waiting'; blockers: Blocker[] }
  | { kind: 'blocked'; blockers: Blocker[] };

const temporary = new Set<Blocker>([
  'ciRunning',
  'deploymentInProgress',
  'serverOffline',
  'unavailable',
]);

export function withRules(
  conditions: Omit<Conditions, 'avoidWeekends'>,
  kinds: Iterable<RuleKind>,
): Conditions {
  const active = new Set(kinds);
  return {
    requireCi: conditions.requireCi || active.has('ciPassed'),
    requirePre: conditions.requirePre || active.has('proAfterPre'),
    requireIdle: conditions.requireIdle,
    avoidWeekends: active.has('noProOnWeekends'),
  };
}

export function evaluate(
  environment: EnvironmentName,
  conditions: Conditions,
  facts: DeploymentFacts,
  moment: Date,
): Verdict {
  const found: Blocker[] = [];
  if (conditions.requireCi) {
    if (facts.ci === 'failed') found.push('ciFailed');
    if (facts.ci === 'running') found.push('ciRunning');
    if (facts.ci === 'unknown') found.push('unavailable');
  }
  if (environment === 'pro') {
    if (conditions.requirePre && !facts.workedInPre) found.push('preNotDeployed');
    if (conditions.avoidWeekends && isWeekend(moment)) found.push('weekend');
  }
  if (facts.version === 'missing') found.push('versionUnavailable');
  if (facts.version === 'unknown') found.push('unavailable');
  if (facts.retired) found.push('retired');
  if (facts.serverOffline) found.push('serverOffline');
  if (conditions.requireIdle && facts.inProgress) found.push('deploymentInProgress');

  if (found.length === 0) return { kind: 'allowed' };
  const kind = found.every((blocker) => temporary.has(blocker)) ? 'waiting' : 'blocked';
  return { kind, blockers: [...new Set(found)] };
}
