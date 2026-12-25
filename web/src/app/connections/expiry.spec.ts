import { expiryOf } from './expiry';

const now = new Date('2026-12-25T12:00:00Z');

describe('expiryOf', () => {
  it.each([
    ['2027-03-25T11:59:00Z', 'ok', 'Quedan 90 días'],
    ['2027-01-08T12:00:01Z', 'ok', 'Quedan 15 días'],
    ['2027-01-08T12:00:00Z', 'wait', 'Quedan 14 días'],
    ['2026-12-25T12:01:00Z', 'wait', 'Queda 1 día'],
    ['2026-12-25T12:00:00Z', 'bad', 'Caducado'],
  ])('says what is left until %s', (expiresAt, kind, label) => {
    expect(expiryOf({ expiresAt }, now)).toMatchObject({ kind, label });
  });

  it('says nothing about a token without an end or an unknown one', () => {
    expect(expiryOf({ expiresAt: null }, now)).toBeUndefined();
    expect(expiryOf({}, now)).toBeUndefined();
  });
});
