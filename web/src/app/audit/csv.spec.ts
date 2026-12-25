import { describe, expect, it } from 'vitest';
import { sheetDate, toCsv } from './csv';
import { startOf } from './filters';

describe('the exported file', () => {
  it('quotes what would break a row and does not run formulas', () => {
    expect(
      toCsv([
        ['Asunto', 'Para'],
        ['Uno; "dos"\ntres', '=1+1'],
        [null, undefined],
      ]),
    ).toBe('\uFEFFAsunto;Para\r\n"Uno; ""dos""\ntres";\'=1+1\r\n;\r\n');
  });

  it('writes the dates so that they can be sorted', () => {
    expect(sheetDate(new Date(2026, 0, 5, 9, 3).toISOString())).toBe('2026-01-05 09:03');
  });
});

describe('a period', () => {
  const now = new Date(2026, 11, 25, 10, 30);

  it('starts at midnight or some days ago', () => {
    expect(startOf('today', now)).toEqual(new Date(2026, 11, 25));
    expect(startOf('week', now).getTime()).toBe(now.getTime() - 7 * 86_400_000);
  });

  it('is 30 days unless another one is known', () => {
    expect(startOf(undefined, now)).toEqual(startOf('month', now));
    expect(startOf('siglo', now)).toEqual(startOf('month', now));
  });
});
