import { describe, expect, it } from 'vitest';
import { allowedFrom, firstOpening, momentAt, nextRun, nextTime } from '../src/domain/calendar';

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

describe('nextTime', () => {
  it.each([
    ['the same day', '19:00', null, '2027-01-01T18:00:00.000Z'],
    ['the day after when it has passed', '09:00', null, '2027-01-02T08:00:00.000Z'],
    ['the next Monday', '09:00', 1, '2027-01-04T08:00:00.000Z'],
    ['the next Sunday', '09:00', 7, '2027-01-03T08:00:00.000Z'],
    ['a week later when it has passed', '09:00', 5, '2027-01-08T08:00:00.000Z'],
  ])('is %s', (_, time, day, expected) => {
    expect(nextTime(time, day, new Date('2027-01-01T17:00:00Z')).toISOString()).toBe(expected);
  });
});

describe('allowedFrom', () => {
  const rules = { avoidWeekends: true, avoidHours: true, closesAt: '20:00', opensAt: '08:00' };
  const allowed = (moment: string, changes = {}) => {
    const { at, movedBy } = allowedFrom(new Date(moment), { ...rules, ...changes });
    return [at.toISOString(), movedBy];
  };

  it.each([
    ['a Monday', '2026-12-28T08:00:00Z', '2026-12-28T08:00:00.000Z', null],
    ['a Saturday', '2027-01-02T08:30:00Z', '2027-01-04T08:30:00.000Z', 'weekend'],
    ['when it closes', '2026-12-28T19:00:00Z', '2026-12-29T07:00:00.000Z', 'hours'],
    ['when it opens', '2026-12-28T07:00:00Z', '2026-12-28T07:00:00.000Z', null],
    ['early in the morning', '2026-12-28T02:00:00Z', '2026-12-28T07:00:00.000Z', 'hours'],
    ['a Friday night', '2027-01-01T20:00:00Z', '2027-01-04T07:00:00.000Z', 'weekend'],
  ])('%s', (_, moment, expected, movedBy) => {
    expect(allowed(moment)).toEqual([expected, movedBy]);
  });

  it('can close during the day', () => {
    const day = { closesAt: '10:00', opensAt: '17:00' };
    expect(allowed('2026-12-28T11:00:00Z', day)).toEqual(['2026-12-28T16:00:00.000Z', 'hours']);
    expect(allowed('2026-12-28T17:00:00Z', day)).toEqual(['2026-12-28T17:00:00.000Z', null]);
  });

  it('allows everything without rules', () => {
    const none = { avoidWeekends: false, avoidHours: false };
    expect(allowed('2027-01-02T22:00:00Z', none)).toEqual(['2027-01-02T22:00:00.000Z', null]);
  });
});

describe('firstOpening', () => {
  const night = { closesAt: '20:00', opensAt: '08:00' };
  const opening = (moment: string, avoidWeekends: boolean, ...hours: (typeof night)[]) => {
    const { at, movedBy } = firstOpening(new Date(moment), { avoidWeekends, hours });
    return [at?.toISOString(), movedBy];
  };

  it('is that moment when nothing closes', () => {
    expect(opening('2027-01-02T22:00:00Z', false)).toEqual(['2027-01-02T22:00:00.000Z', null]);
  });

  it('adds up everything that closes', () => {
    const lunch = { closesAt: '08:00', opensAt: '10:30' };
    expect(opening('2026-12-28T20:00:00Z', false, lunch, night)).toEqual([
      '2026-12-29T09:30:00.000Z',
      'hours',
    ]);
    expect(opening('2027-01-01T20:00:00Z', true, night, lunch)).toEqual([
      '2027-01-04T09:30:00.000Z',
      'weekend',
    ]);
  });

  it('does not exist when together they never open', () => {
    const day = { closesAt: '08:00', opensAt: '20:00' };
    expect(opening('2026-12-28T20:00:00Z', false, night, day)).toEqual([undefined, 'hours']);
  });
});
