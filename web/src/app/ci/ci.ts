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
export type CiStep = {
  name: string;
  status: StageStatus;
  isCut: boolean;
  startedAt: string | null;
  finishedAt: string | null;
};
export type CiJob = CiStep & {
  id: string | null;
  isRetryable: boolean;
  steps: CiStep[];
};
/** A job or, when there are several workflows, one of them or a check of others. */
export type CiPart = CiJob & { jobs?: CiJob[]; url?: string | null };
export type CurrentCi = CiRun & {
  jobs: CiPart[];
  /** False when nothing in it can be cut or repeated from here. */
  isCuttable: boolean;
};
export type Ci = { current: CurrentCi | null; others: CiRun[] };
type Seconds = Partial<Record<string, number>>;
export type UsualDurations = {
  total: number | null;
  jobs: Seconds;
  steps: Partial<Record<string, Seconds>>;
};

export type CiState = CiRun['status'] | 'late';

const LATE_AFTER = 1.2;
const SLOW_AFTER = 2;
const SLOW_BY = 30;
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

/** When only some jobs are repeated, the ones kept in green ended before this attempt. */
export function expectedTime(run: CurrentCi, usual: UsualDurations) {
  const repeated = run.jobs.filter(
    ({ finishedAt }) => !finishedAt || Date.parse(finishedAt) > Date.parse(run.startedAt),
  );
  if (repeated.length === 0 || repeated.length === run.jobs.length) return usual.total;
  return Math.max(...repeated.map(({ name }) => usual.jobs[name] ?? 0)) || null;
}

/** What did not pass goes first, and opens when there is something to look at in it. */
export function describeParts(run: CurrentCi, usual: UsualDurations, now: number) {
  const parts = run.jobs.toSorted((one, other) => rankOf(one) - rankOf(other));
  const running = parts.filter(({ status }) => status === 'running');
  const [open] = hasEnded(run) ? parts.filter(isUnfinished) : running.length === 1 ? running : [];
  return parts.map((part) => ({
    ...part,
    ...describeJob(part, usual.jobs[part.name], now),
    key: part.id ?? `${part.name} ${part.url ?? ''}`,
    steps: describeSteps(part, usual.steps[part.name] ?? {}, now),
    jobs: (part.jobs ?? [])
      .toSorted((one, other) => rankOf(one) - rankOf(other))
      .map((job) => ({ ...job, ...describeJob(job, undefined, now) })),
    isOpen: part === open,
  }));
}

export const retryableJobs = (run: CurrentCi) =>
  run.jobs.flatMap((part) => [part, ...(part.jobs ?? [])]).filter((job) => job.isRetryable);

const leavesOf = (run: CurrentCi) =>
  run.jobs.flatMap((part): CiJob[] => (part.jobs?.length ? part.jobs : [part]));

export const countUnfinished = (run: CurrentCi) => leavesOf(run).filter(isUnfinished).length;

/** How many have ended, when there are several. */
export function tallyOf({ jobs }: CurrentCi) {
  if (jobs.length < 2) return '';
  const ended = jobs.filter(({ status }) => status !== 'running' && status !== 'waiting').length;
  const kind = jobs.some(({ jobs: inside }) => inside?.length) ? 'workflows' : 'trabajos';
  return `${ended} de ${jobs.length} ${kind}`;
}

const isUnfinished = ({ status, isCut }: CiStep) => status === 'failed' || isCut;

function rankOf(step: CiStep) {
  if (isUnfinished(step)) return 0;
  return step.status === 'succeeded' ? 2 : 1;
}

/** GitHub adds its own steps to prepare and clean the machine. */
const isHousekeeping = (name: string) =>
  /^(Set up job|Complete job|Initialize containers|Stop containers|Post |Run actions\/)/.test(name);

function describeSteps({ steps }: CiJob, usual: Seconds, now: number) {
  return steps.flatMap((step) => {
    const { name, status, startedAt, finishedAt } = step;
    if (!startedAt || status === 'waiting' || (status === 'skipped' && !step.isCut)) return [];
    const expected = usual[name];
    const seconds = ((finishedAt ? Date.parse(finishedAt) : now) - Date.parse(startedAt)) / 1000;
    const isSlow = !!expected && seconds > expected * SLOW_AFTER && seconds - expected > SLOW_BY;
    if (isHousekeeping(name) && !isSlow && !isUnfinished(step)) return [];
    return {
      name: name.replace(/^Run /, ''),
      dot: status === 'skipped' ? ('none' as const) : status,
      time: status === 'failed' ? 'Falla' : longDuration(startedAt, finishedAt, now),
      usual: isSlow ? `Suele ${approximately(expected)}` : '',
    };
  });
}

export function describeJob(job: CiStep, usual: number | undefined, now: number) {
  const { status, startedAt, finishedAt } = job;
  const name = jobName(job.name);
  const expected = usual ? minutes(usual) : '';
  if (status === 'waiting') return { name, dot: 'queued' as const, time: expected };
  const time =
    startedAt && startedAt !== finishedAt ? longDuration(startedAt, finishedAt, now) : '';
  if (job.isCut) return { name, dot: 'none' as const, time: joined('Cortada', time) };
  if (status === 'skipped') return { name, dot: 'none' as const, time: 'Sin hacer' };
  if (status === 'failed') return { name, dot: status, time: joined('Falla', time) };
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

const joined = (...texts: string[]) => texts.filter(Boolean).join(' · ');

const approximately = (seconds: number) =>
  seconds < 60 ? `${Math.max(1, Math.round(seconds))} s` : minutes(seconds);

const minutes = (seconds: number) => `${Math.max(1, Math.round(seconds / 60))} min`;

export const remainingText = (count: number) =>
  count === 1 ? 'Queda 1 min' : `Quedan unos ${count} min`;
