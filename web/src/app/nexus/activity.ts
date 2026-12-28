import { remainingText } from '../ci/ci';
import {
  type CiSummary,
  calm,
  describeCi,
  joined,
  minutesLeft,
  passedText,
  type Situation,
  shortened,
} from '../ci/situation';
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
  ci: CiSummary | null;
};

type Known = {
  /** Without changes there is no version waiting for the CI. */
  hasChanges: boolean;
  usualCi: number | null;
  latest: string;
  now: number;
};

export function describeSituation({ deployment, ci }: Activity, known: Known): Situation {
  if (deployment) return describeDeployment(deployment, known.now);
  if (ci && ci.status !== 'passed' && known.hasChanges) {
    const { usualCi: usual, now } = known;
    return { ...describeCi(ci, { branch: 'master', usual, now }), link: ['/nexus/new'] };
  }
  const detail =
    ci?.status === 'passed' && ci.finishedAt ? passedText(ci.finishedAt, known.now) : known.latest;
  return { ...calm, state: 'free', dot: 'passed', reason: '', detail };
}

function describeDeployment(
  { id, version, returning, phases, startedAt, usual }: NonNullable<Activity['deployment']>,
  now: number,
): Situation {
  const done = phases.filter(({ status }) => status === 'succeeded').length;
  const step = Math.min(done + 1, phases.length);
  const minutes = minutesLeft(startedAt, usual, now);
  const left = minutes ? remainingText(minutes) : '';
  return {
    state: 'busy',
    dot: 'running',
    reason: `${returning ? 'Volviendo a' : 'Desplegando'} ${version ?? 'master'}`,
    detail: joined(`Paso ${step} de ${phases.length}`, left),
    short: shortened(left),
    percent: Math.round(((step - 0.5) / phases.length) * 100),
    late: false,
    link: ['/nexus/deployments', id],
  };
}
