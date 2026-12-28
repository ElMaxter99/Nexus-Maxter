import {
  badgeOfJourney,
  filterHistory,
  type HistoryEntry,
  type JourneyStep,
  nameOfStep,
  summaryOfWeek,
  weeksOf,
} from './version-journey';

const now = new Date('2026-12-30T18:00:00Z');
const step = (changes: Partial<JourneyStep> = {}): JourneyStep => ({
  kind: 'deployed',
  environment: 'pro',
  at: '2026-12-30T08:00:00Z',
  scheduled: false,
  author: null,
  other: null,
  operationId: null,
  runId: null,
  scheduleId: null,
  reason: null,
  ...changes,
});
const entry = (id: string, changes: Partial<HistoryEntry> = {}): HistoryEntry => ({
  id,
  component: 'api',
  key: id,
  name: id,
  goal: 'pro',
  action: null,
  state: 'active',
  at: '2026-12-30T08:00:00Z',
  created: null,
  places: { pre: null, pro: null },
  planned: null,
  ways: { hand: true, scheduled: false },
  failure: null,
  hit: null,
  ...changes,
});
const inPro = (scheduled: boolean | null) =>
  entry('v1', { places: { pre: null, pro: step({ scheduled }) } });

describe('the history of a project', () => {
  it('counts what reached PRO each week, also without Nexus', () => {
    const [hand, scheduled, outside] = [false, true, null].map(inPro) as [
      HistoryEntry,
      HistoryEntry,
      HistoryEntry,
    ];
    const deploying = entry('v2', { places: { pre: null, pro: step({ kind: 'deploying' }) } });
    expect(summaryOfWeek([entry('v1'), deploying])).toBe('Sin despliegues en PRO');
    expect(summaryOfWeek([hand])).toBe('1 despliegue en PRO · a mano');
    expect(summaryOfWeek([scheduled, scheduled])).toBe('2 despliegues en PRO · programados');
    expect(summaryOfWeek([hand, scheduled, outside])).toBe(
      '3 despliegues en PRO · 1 a mano · 1 programado · 1 fuera de Nexus',
    );
    const older = { ...hand, at: '2026-12-22T08:00:00Z' };
    expect(weeksOf([older, scheduled], now).map(({ name }) => name)).toEqual([
      'Esta semana',
      'Semana pasada',
    ]);
  });

  it('filters by how, component, state and date', () => {
    const all = [
      entry('both', { ways: { hand: true, scheduled: true } }),
      entry('scheduled', { ways: { hand: false, scheduled: true }, state: 'pending' }),
      entry('web', { component: 'web', state: 'retired' }),
      entry('unchanged', { state: 'unchanged' }),
      entry('old', { at: '2026-11-01T12:00:00Z' }),
    ];
    const ids = (filters: object) => filterHistory(all, filters, now).map(({ id }) => id);
    expect(ids({})).toEqual(['both', 'scheduled', 'web']);
    expect(ids({ how: 'hand' })).toEqual(['both', 'web']);
    expect(ids({ how: 'scheduled' })).toEqual(['both', 'scheduled']);
    expect(ids({ component: 'web', state: 'previous' })).toEqual(['web']);
    expect(ids({ state: 'unchanged' })).toEqual(['unchanged']);
    expect(ids({ state: 'active', period: 'year' })).toEqual(['both', 'old']);
  });

  it('says where each thing happened and why it failed', () => {
    expect(nameOfStep(step({ kind: 'failed', environment: 'pre' }))).toBe(
      'Despliegue fallido en PRE',
    );
    expect(nameOfStep(step({ kind: 'returned', other: 'v1.0.0' }))).toBe('Vuelta a v1.0.0');
    const failed = entry('v1', { state: 'failed' });
    const labels = ['verify', 'ciFailed', 'Command failed', null].map(
      (reason) => badgeOfJourney(failed, reason).label,
    );
    expect(labels).toEqual(['La web no responde', 'CI con fallos', 'Fallida', 'Fallida']);
    expect(badgeOfJourney(entry('v1', { state: 'pending', goal: 'pre' }), null).label).toBe(
      'Sin desplegar',
    );
  });
});
