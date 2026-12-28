import { type CiRun, isActive, jobName, progressOf, remainingText } from '../ci/ci';
import { elapsed } from '../core/text';
import type { DotStatus } from '../deploy/dot';
import { longDuration } from '../deploy/wording';
import type { Phase } from './nexus';

export type Activity = {
  deployment: {
    id: string;
    version: string | null;
    returning: boolean;
    phases: Phase[];
    startedAt: string;
    /** In seconds. */
    usual: number | null;
  } | null;
  /** The last one of master, only in the official repository. */
  ci: (Pick<CiRun, 'commit' | 'status' | 'startedAt' | 'finishedAt'> & { failed: string[] }) | null;
};

export type Situation = {
  state: 'free' | 'busy' | 'blocked';
  dot: DotStatus;
  reason: string;
  detail: string;
  percent: number | null;
  late: boolean;
  link: string[] | null;
};

type Known = {
  /** Without changes there is no version waiting for the CI. */
  hasChanges: boolean;
  usualCi: number | null;
  latest: string;
  now: number;
};

const calm = { percent: null, late: false, link: null };

export function describeSituation({ deployment, ci }: Activity, known: Known): Situation {
  if (deployment) return describeDeployment(deployment, known.now);
  if (ci && ci.status !== 'passed' && known.hasChanges) return describeCi(ci, known);
  const detail =
    ci?.status === 'passed' && ci.finishedAt
      ? `CI en verde · ${elapsed(ci.finishedAt, new Date(known.now))}`
      : known.latest;
  return { ...calm, state: 'free', dot: 'passed', reason: '', detail };
}

function describeDeployment(
  { id, version, returning, phases, startedAt, usual }: NonNullable<Activity['deployment']>,
  now: number,
): Situation {
  const done = phases.filter(({ status }) => status === 'succeeded').length;
  const step = Math.min(done + 1, phases.length);
  const left = usual ? Math.ceil((usual - (now - Date.parse(startedAt)) / 1000) / 60) : 0;
  return {
    state: 'busy',
    dot: 'running',
    reason: `${returning ? 'Volviendo a' : 'Desplegando'} ${version ?? 'master'}`,
    detail: joined(`Paso ${step} de ${phases.length}`, left > 0 ? remainingText(left) : ''),
    percent: Math.round(((step - 0.5) / phases.length) * 100),
    late: false,
    link: ['/nexus/deployments', id],
  };
}

const ciReasons = {
  queued: 'CI de master en cola',
  running: 'CI de master en curso',
  late: 'CI de master lenta',
  passed: 'CI en verde',
  failed: 'CI de master con fallos',
  cancelled: 'CI de master cortada',
} as const;

function describeCi(ci: NonNullable<Activity['ci']>, { usualCi, now }: Known): Situation {
  const link = ['/nexus/new'];
  if (!isActive(ci)) {
    const when = elapsed(ci.finishedAt ?? ci.startedAt, new Date(now));
    return {
      ...calm,
      state: 'blocked',
      dot: ci.status === 'failed' ? 'failed' : 'cut',
      reason: ciReasons[ci.status],
      detail: joined(when, ci.failed.map(jobName).join(', ')),
      link,
    };
  }
  const progress = progressOf(ci, usualCi, now);
  const time = longDuration(ci.startedAt, null, now);
  return {
    state: 'busy',
    dot: progress.state === 'late' ? 'late' : ci.status === 'queued' ? 'queued' : 'running',
    reason: ciReasons[progress.state],
    detail: joined(time, progress.left),
    percent: progress.percent,
    late: progress.state === 'late',
    link,
  };
}

const joined = (...texts: string[]) => texts.filter(Boolean).join(' · ');
