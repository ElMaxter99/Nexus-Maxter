import {
  type CiPart,
  type CiRun,
  type CurrentCi,
  countUnfinished,
  describeJob,
  describeParts,
  expectedTime,
  hasEnded,
  otherTime,
  progressOf,
  retryableJobs,
  tallyOf,
} from './ci';

const run: CiRun = {
  id: '1',
  title: 'Historial',
  branch: 'master',
  commit: 'a'.repeat(40),
  status: 'running',
  startedAt: '2026-12-28T07:00:00Z',
  finishedAt: null,
  url: '',
};
const part = (name: string, changes: Partial<CiPart> = {}): CiPart => ({
  id: name,
  name,
  status: 'succeeded',
  isCut: false,
  isRetryable: false,
  startedAt: run.startedAt,
  finishedAt: '2026-12-28T07:03:00Z',
  steps: [],
  ...changes,
});
const cutPart = (name: string, changes: Partial<CiPart> = {}) =>
  part(name, { status: 'skipped', isCut: true, isRetryable: true, ...changes });
const current = (jobs: CiPart[], changes: Partial<CurrentCi> = {}): CurrentCi => ({
  ...run,
  status: 'cancelled',
  finishedAt: '2026-12-28T07:15:00Z',
  isCuttable: true,
  jobs,
  ...changes,
});
const USUAL = 1020;
const after = (minutes: number, seconds = 0) =>
  Date.parse(run.startedAt) + (minutes * 60 + seconds) * 1000;

describe('the CI', () => {
  it('says how long it has taken and how much is left', () => {
    expect(progressOf(run, USUAL, after(6, 12))).toEqual({
      state: 'running',
      percent: 36,
      elapsed: '6 min 12 s',
      left: 'Quedan unos 11 min',
    });
    expect(progressOf(run, USUAL, after(16, 30)).left).toBe('Queda 1 min');
    expect(progressOf(run, null, after(6)).percent).toBeNull();
  });

  it('has not ended while a workflow is still running', () => {
    const failed = (status: CiPart['status']) =>
      current([part('CI', { status })], { status: 'failed' });
    expect(hasEnded(failed('running'))).toBe(false);
    expect(hasEnded(failed('failed'))).toBe(true);
  });

  it('is late only well after the usual time', () => {
    expect(progressOf(run, USUAL, after(18))).toMatchObject({
      state: 'running',
      percent: 96,
      left: 'Suele tardar 17 min',
    });
    expect(progressOf(run, USUAL, after(24)).state).toBe('late');
  });

  it('tells a queue and a cut from the rest', () => {
    expect(progressOf({ ...run, status: 'queued' }, USUAL, after(0, 20))).toMatchObject({
      percent: 0,
      elapsed: '20 s en cola',
      left: 'Suele tardar 17 min',
    });
    const cut = { ...run, status: 'cancelled' as const, finishedAt: '2026-12-28T07:06:12Z' };
    expect(progressOf(cut, USUAL, after(30)).elapsed).toBe('A los 6 min 12 s');
    expect(describeJob(cutPart('web'), 960, after(30)).time).toBe('Cortada · 3 min 00 s');
    const unstarted = { startedAt: null, finishedAt: null };
    expect(describeJob(cutPart('web', unstarted), 960, after(30)).time).toBe('Cortada');
    const skipped = part('web', { status: 'skipped', ...unstarted });
    expect(describeJob(skipped, 960, after(30)).time).toBe('Sin hacer');
  });

  it('compares each job and each other CI with its usual time', () => {
    const job = part('safari', { status: 'running', finishedAt: null });
    expect(describeJob(job, 720, after(6))).toEqual({
      name: 'Safari',
      dot: 'running',
      time: '6 min 00 s de 12 min',
    });
    expect(describeJob(job, 720, after(20)).dot).toBe('late');
    expect(otherTime(run, USUAL, after(3, 5))).toBe('3 min 05 s de 17 min');
  });

  it('puts first and opens what did not pass, with the step where it stopped', () => {
    const step = (name: string, from: number, to: number, changes = {}) => ({
      name,
      status: 'succeeded' as const,
      isCut: false,
      startedAt: new Date(after(from)).toISOString(),
      finishedAt: new Date(after(to)).toISOString(),
      ...changes,
    });
    const safari = cutPart('Safari 2', {
      steps: [
        step('Set up job', 0, 0),
        step('Run npm ci', 0, 1),
        step('Run npm run e2e:safari', 1, 15, { status: 'skipped', isCut: true }),
        step('Upload', 15, 15, { status: 'skipped' }),
        step('Post Run actions/checkout@v7', 15, 15),
      ],
    });
    const usual = {
      total: 420,
      jobs: {},
      steps: { 'Safari 2': { 'Run npm ci': 50, 'Run npm run e2e:safari': 240 } },
    };
    const ci = current([part('api'), safari, cutPart('Web 1')]);
    const parts = describeParts(ci, usual, after(30));
    expect(parts.map(({ name, isOpen }) => [name, isOpen])).toEqual([
      ['Safari 2', true],
      ['Web 1', false],
      ['API', false],
    ]);
    expect(parts[0]?.steps).toEqual([
      { name: 'npm ci', dot: 'succeeded', time: '1 min 00 s', usual: '' },
      { name: 'npm run e2e:safari', dot: 'none', time: '14 min 00 s', usual: 'Suele 4 min' },
    ]);
  });

  it('counts the jobs to repeat, also inside the workflows', () => {
    const workflow = part('CI', { jobs: [cutPart('Tests'), part('Lint')] });
    expect(retryableJobs(current([workflow, cutPart('Web 1')]))).toHaveLength(2);
  });

  it('waits only for what is repeated', () => {
    const usual = { total: 420, jobs: { api: 180, 'Safari 2': 280 }, steps: {} };
    const safari = part('Safari 2', { status: 'running', finishedAt: null });
    const again = { status: 'running' as const, startedAt: '2026-12-28T08:00:00Z' };
    expect(expectedTime(current([part('api'), safari], again), usual)).toBe(280);
    expect(expectedTime(current([part('api'), safari]), usual)).toBe(420);
  });
});

describe('the checks in a line', () => {
  it('count what has ended, whether they are jobs or workflows', () => {
    const jobs = [part('api'), part('web', { status: 'running' }), cutPart('safari')];
    expect(tallyOf(current(jobs))).toBe('2 de 3 trabajos');
    expect(tallyOf(current([part('CI', { jobs }), part('Sonar', { status: 'waiting' })]))).toBe(
      '1 de 2 workflows',
    );
    expect(tallyOf(current([part('api')]))).toBe('');
  });

  it('count each job that did not pass, wherever it is', () => {
    const jobs = [part('Lint'), part('Tests', { status: 'failed' }), cutPart('Build')];
    const sonar = part('Sonar', { status: 'failed' });
    expect(countUnfinished(current([part('CI', { status: 'failed', jobs }), sonar]))).toBe(3);
  });
});
