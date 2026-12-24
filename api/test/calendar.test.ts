import { describe, expect, it } from 'vitest';
import { momentAt, nextRun } from '../src/domain/calendar';

describe('momentAt', () => {
  it.each([
    ['winter', '2026-12-24', '03:00', '2026-12-24T02:00:00.000Z'],
    ['summer', '2026-07-01', '03:00', '2026-07-01T01:00:00.000Z'],
    ['a skipped time', '2027-03-28', '02:30', '2027-03-28T01:30:00.000Z'],
    ['just after the skip', '2027-03-28', '03:00', '2027-03-28T01:00:00.000Z'],
    ['a repeated time', '2026-10-25', '02:30', '2026-10-25T00:30:00.000Z'],
    ['after the repeat', '2026-10-25', '03:00', '2026-10-25T02:00:00.000Z'],
  ])('%s', (_, date, time, expected) => {
    expect(momentAt(date, time).toISOString()).toBe(expected);
  });
});

describe('nextRun', () => {
  const run = (repeat: 'once' | 'daily' | 'weekdays' | 'weekly', date: string, after: string) =>
    nextRun({ date, time: '07:00', repeat }, new Date(after))?.toISOString() ?? null;

  it.each([
    ['once', '2026-12-24', '2026-12-24T05:59:00Z', '2026-12-24T06:00:00.000Z'],
    ['once', '2026-12-24', '2026-12-24T06:00:00Z', null],
    ['daily', '2026-12-20', '2026-12-24T06:00:00Z', '2026-12-25T06:00:00.000Z'],
    ['daily', '2027-01-10', '2026-12-24T06:00:00Z', '2027-01-10T06:00:00.000Z'],
    ['weekdays', '2026-12-20', '2026-12-25T06:00:00Z', '2026-12-28T06:00:00.000Z'],
    ['weekdays', '2026-12-26', '2026-12-24T06:00:00Z', '2026-12-28T06:00:00.000Z'],
    ['weekly', '2026-12-24', '2026-12-24T06:00:00Z', '2026-12-31T06:00:00.000Z'],
    ['daily', '2027-03-20', '2027-03-27T06:00:00Z', '2027-03-28T05:00:00.000Z'],
  ] as const)('%s from %s after %s is %s', (repeat, date, after, expected) => {
    expect(run(repeat, date, after)).toBe(expected);
  });
});
