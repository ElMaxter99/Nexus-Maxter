import { type CiRun, describeJob, hasEnded, otherTime, progressOf } from './ci';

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
    const job = { name: 'CI', startedAt: run.startedAt, finishedAt: null };
    const failed = { ...run, status: 'failed' as const, isCuttable: true };
    expect(hasEnded({ ...failed, jobs: [{ ...job, status: 'running' }] })).toBe(false);
    expect(hasEnded({ ...failed, jobs: [{ ...job, status: 'failed' }] })).toBe(true);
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
    const job = { name: 'web', status: 'skipped' as const, startedAt: null, finishedAt: null };
    expect(describeJob(job, cut, 960, after(30)).time).toBe('Cortada');
  });

  it('compares each job and each other CI with its usual time', () => {
    const job = {
      name: 'safari',
      status: 'running' as const,
      startedAt: run.startedAt,
      finishedAt: null,
    };
    expect(describeJob(job, run, 720, after(6))).toEqual({
      name: 'Safari',
      dot: 'running',
      time: '6 min 00 s de 12 min',
    });
    expect(describeJob(job, run, 720, after(20)).dot).toBe('late');
    expect(otherTime(run, USUAL, after(3, 5))).toBe('3 min 05 s de 17 min');
  });
});
