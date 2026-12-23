import { describe, expect, it } from 'vitest';
import { addressRange, deviceName } from '../src/auth/client';
import { authenticatorCode, matchingStep } from '../src/security/authenticator';
import { decodeBase32, encodeBase32 } from '../src/security/encoding';

const secret = encodeBase32(new TextEncoder().encode('12345678901234567890'));

describe('authenticator codes', () => {
  it.each([
    [59, '287082'],
    [1111111109, '081804'],
    [1234567890, '005924'],
    [20000000000, '353130'],
  ])('matches RFC 6238 at second %s', async (second, code) => {
    expect(await authenticatorCode(secret, Math.floor(second / 30))).toBe(code);
  });

  it('accepts one step of clock drift and no more', async () => {
    const code = await authenticatorCode(secret, 100);

    expect(await matchingStep(secret, code, new Date(101 * 30_000))).toBe(100);
    expect(await matchingStep(secret, code, new Date(102 * 30_000))).toBeNull();
  });

  it('writes the secret as apps expect it', () => {
    expect(secret).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(new TextDecoder().decode(decodeBase32(secret))).toBe('12345678901234567890');
  });
});

describe('client', () => {
  it.each([
    ['192.0.2.1', '192.0.2.1'],
    ['::ffff:192.0.2.1', '192.0.2.1'],
    ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
    ['2001:db8::1', '2001:db8:0:0::/64'],
  ])('groups %s as %s', (address, range) => {
    expect(addressRange(address)).toBe(range);
  });

  it.each([
    [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Version/19.0 Safari/604.1',
      'iPhone, Safari',
    ],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/149.0 Safari/537.36', 'Mac, Chrome'],
    ['curl/8.0', 'Dispositivo desconocido'],
  ])('names %s', (userAgent, name) => {
    expect(deviceName(userAgent)).toBe(name);
  });
});
