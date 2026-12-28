import {
  filterHistory,
  type HistoryEntry,
  type JourneyStep,
  summaryOfWeek,
  weeksOf,
} from './journey';

const now = new Date('2026-01-07T12:00:00Z');
const step = (at: string, scheduled: boolean | null = false): JourneyStep => ({
  kind: 'deployed',
  at,
  scheduled,
  author: null,
  other: null,
  deploymentId: null,
  runId: null,
  reason: null,
  returned: false,
});
const entry = (id: string, changes: Partial<HistoryEntry>): HistoryEntry => ({
  id,
  version: id,
  action: null,
  state: 'deployed',
  created: null,
  deployed: null,
  failure: null,
  planned: null,
  ...changes,
});
const deployed = (at: string, scheduled = false) => entry(at, { deployed: step(at, scheduled) });

describe('the history of Nexus', () => {
  it('names each week, also across months and years', () => {
    const weeks = weeksOf(
      [
        '2026-01-05T12:00:00Z',
        '2026-01-04T12:00:00Z',
        '2025-12-24T12:00:00Z',
        '2025-12-03T12:00:00Z',
      ].map((at) => deployed(at)),
      now,
    );
    expect(weeks.map(({ name }) => name)).toEqual([
      'Esta semana',
      'Semana pasada',
      '22 – 28 dic 2025',
      '1 – 7 dic 2025',
    ]);
  });

  it('counts what was deployed by hand and by a schedule', () => {
    const hand = deployed('2026-01-05T12:00:00Z');
    const scheduled = deployed('2026-01-06T12:00:00Z', true);
    expect(summaryOfWeek([])).toBe('Sin despliegues');
    expect(summaryOfWeek([entry('v1', { state: 'pending' })])).toBe('Sin despliegues');
    expect(summaryOfWeek([hand])).toBe('1 despliegue · a mano');
    expect(summaryOfWeek([scheduled, scheduled])).toBe('2 despliegues · programados');
    expect(summaryOfWeek([hand, scheduled])).toBe('2 despliegues · 1 a mano · 1 programado');
  });

  it('filters by how, by state and by date', () => {
    const at = '2026-01-06T12:00:00Z';
    const all = [
      entry('hand', { created: step(at), deployed: step(at) }),
      entry('mixed', { created: step(at), planned: step(at, true), state: 'pending' }),
      entry('scheduled', { created: step(at, true), state: 'replaced' }),
      entry('unchanged', { created: step(at, true), state: 'unchanged' }),
      entry('others', { created: step(at, null), deployed: step(at), state: 'installed' }),
      deployed('2025-11-01T12:00:00Z'),
    ];
    const ids = (filters: object) => filterHistory(all, filters, now).map(({ id }) => id);
    expect(ids({})).toEqual(['hand', 'mixed', 'scheduled', 'others']);
    expect(ids({ how: 'hand' })).toEqual(['hand', 'others']);
    expect(ids({ how: 'mixed' })).toEqual(['mixed']);
    expect(ids({ how: 'scheduled' })).toEqual(['scheduled']);
    expect(ids({ state: 'unchanged' })).toEqual(['unchanged']);
    expect(ids({ state: 'deployed', period: 'year' })).toEqual([
      'hand',
      'others',
      '2025-11-01T12:00:00Z',
    ]);
  });

  it('puts a failure in its own week, not in the one of its version', () => {
    const failed = entry('v1', {
      state: 'failed',
      created: step('2025-10-01T12:00:00Z'),
      failure: step('2026-01-06T12:00:00Z', true),
    });
    expect(weeksOf(filterHistory([failed], {}, now), now)).toMatchObject([
      { name: 'Esta semana', entries: [{ id: 'v1' }] },
    ]);
  });
});
