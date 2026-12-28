import type { StageStatus } from '../deploy/deployment';
import type { DotStatus } from '../deploy/dot';
import { longDuration } from '../deploy/wording';

export type CiRun = {
  id: string;
  title: string;
  branch: string | null;
  commit: string;
  status: 'queued' | 'running' | 'passed' | 'failed' | 'cancelled';
  startedAt: string;
  finishedAt: string | null;
  url: string;
};
export type CiJob = {
  name: string;
  status: StageStatus;
  startedAt: string | null;
  finishedAt: string | null;
};
export type CurrentCi = CiRun & {
  jobs: CiJob[];
  /** False when nothing in it can be cut or repeated from here. */
  isCuttable: boolean;
};
export type Ci = { current: CurrentCi | null; others: CiRun[] };
export type UsualDurations = { total: number | null; jobs: Partial<Record<string, number>> };

export type CiState = CiRun['status'] | 'late';

const LATE_AFTER = 1.2;
const ALMOST = 96;
const names: Partial<Record<string, string>> = { api: 'API', web: 'Web', safari: 'Safari' };

export const jobName = (name: string) => names[name] ?? name;

export const isActive = ({ status }: Pick<CiRun, 'status'>) =>
  status === 'queued' || status === 'running';

/** A CI may have failed already while some of it is still running. */
export const hasEnded = (run: CurrentCi) =>
  !isActive(run) && !run.jobs.some(({ status }) => status === 'running' || status === 'waiting');

export const stateTexts: Record<CiState, string> = {
  queued: 'CI en cola',
  running: 'CI en curso',
  late: 'CI más lenta de lo normal',
  passed: 'CI en verde',
  failed: 'La CI ha fallado',
  cancelled: 'CI cortada',
};

export const stateDots: Record<CiState, DotStatus> = {
  queued: 'queued',
  running: 'running',
  late: 'late',
  passed: 'passed',
  failed: 'failed',
  cancelled: 'none',
};

export function progressOf(
  run: Pick<CiRun, 'status' | 'startedAt' | 'finishedAt'>,
  usual: number | null,
  now: number,
) {
  const seconds = Math.max(0, (now - Date.parse(run.startedAt)) / 1000);
  const elapsed = longDuration(run.startedAt, run.finishedAt, now);
  const expected = usual ? `Suele tardar ${minutes(usual)}` : '';
  if (run.status === 'queued') {
    return { state: run.status, percent: 0, elapsed: `${elapsed} en cola`, left: expected };
  }
  if (run.status === 'cancelled') {
    return { state: run.status, percent: null, elapsed: `A los ${elapsed}`, left: '' };
  }
  if (run.status !== 'running') return { state: run.status, percent: null, elapsed, left: '' };
  if (!usual) return { state: run.status, percent: null, elapsed, left: '' };
  const state: CiState = seconds > usual * LATE_AFTER ? 'late' : 'running';
  const remaining = Math.ceil((usual - seconds) / 60);
  return {
    state,
    percent: Math.min(ALMOST, Math.round((seconds / usual) * 100)),
    elapsed,
    left: remaining > 0 ? remainingText(remaining) : expected,
  };
}

export function describeJob(job: CiJob, run: CiRun, usual: number | undefined, now: number) {
  const { status, startedAt, finishedAt } = job;
  const name = jobName(job.name);
  const expected = usual ? minutes(usual) : '';
  if (status === 'waiting') return { name, dot: 'queued' as const, time: expected };
  if (status === 'skipped') {
    return { name, dot: 'none' as const, time: run.status === 'cancelled' ? 'Cortada' : '' };
  }
  if (status === 'failed') return { name, dot: status, time: 'Falla' };
  const time = startedAt ? longDuration(startedAt, finishedAt, now) : '';
  if (status !== 'running' || !usual || !startedAt) return { name, dot: status, time };
  const seconds = (now - Date.parse(startedAt)) / 1000;
  if (seconds > usual * LATE_AFTER) return { name, dot: 'late' as const, time };
  return { name, dot: status, time: seconds < usual ? `${time} de ${expected}` : time };
}

export function otherTime(run: CiRun, usual: number | null, now: number) {
  const elapsed = longDuration(run.startedAt, run.finishedAt, now);
  if (run.status === 'queued') return `${elapsed} en cola`;
  return usual ? `${elapsed} de ${minutes(usual)}` : elapsed;
}

const minutes = (seconds: number) => `${Math.max(1, Math.round(seconds / 60))} min`;

export const remainingText = (count: number) =>
  count === 1 ? 'Queda 1 min' : `Quedan unos ${count} min`;
