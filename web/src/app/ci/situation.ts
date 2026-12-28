import { elapsed } from '../core/text';
import type { DotStatus } from '../deploy/dot';
import { longDuration } from '../deploy/wording';
import { type CiRun, isActive, jobName, progressOf } from './ci';

export type Situation = {
  state: 'free' | 'busy' | 'blocked';
  dot: DotStatus;
  reason: string;
  detail: string;
  /** The most useful part of the detail, for where there is no room for all of it. */
  short: string;
  percent: number | null;
  late: boolean;
  link: string[] | null;
};

export type CiSummary = Pick<CiRun, 'commit' | 'status' | 'startedAt' | 'finishedAt'> & {
  failed: string[];
};

const endings = {
  queued: 'en cola',
  running: 'en curso',
  late: 'lenta',
  passed: 'en verde',
  failed: 'con fallos',
  cancelled: 'cortada',
} as const;

export const calm = { short: '', percent: null, late: false, link: null };

/** What a CI that has not passed means for whoever wants to create a version. */
export function describeCi(
  ci: CiSummary,
  { branch, usual, now }: { branch: string | null; usual: number | null; now: number },
): Situation {
  const name = branch ? `CI de ${branch}` : 'CI';
  if (!isActive(ci)) {
    const when = elapsed(ci.finishedAt ?? ci.startedAt, new Date(now));
    const failed = ci.failed.map(jobName).join(', ');
    return {
      ...calm,
      state: 'blocked',
      dot: ci.status === 'failed' ? 'failed' : 'cut',
      reason: `${name} ${endings[ci.status]}`,
      detail: joined(when, failed),
      short: ci.failed.length === 1 ? failed : when,
    };
  }
  const { state, left, percent } = progressOf(ci, usual, now);
  const time = longDuration(ci.startedAt, null, now);
  return {
    ...calm,
    state: 'busy',
    dot: state === 'late' ? 'late' : ci.status === 'queued' ? 'queued' : 'running',
    reason: `${name} ${endings[state]}`,
    detail: joined(time, left),
    short: shortened(left) || time,
    percent,
    late: state === 'late',
  };
}

export const shortened = (time: string) => time.replace(' unos ', ' ').replace(' tardar ', ' ');

export const passedText = (finishedAt: string, now: number) =>
  joined('CI en verde', elapsed(finishedAt, new Date(now)));

export const joined = (...texts: string[]) => texts.filter(Boolean).join(' · ');

/** How long is left of what usually takes so many seconds, or nothing when it should have ended. */
export const minutesLeft = (startedAt: string, usual: number | null, now: number) =>
  usual ? Math.max(0, Math.ceil((usual - (now - Date.parse(startedAt)) / 1000) / 60)) : 0;
