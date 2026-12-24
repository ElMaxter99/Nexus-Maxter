import { expect, it } from 'vitest';
import { appToken } from '../src/security/app-token';
import { pem } from './network';

it('reuses the app token for five minutes, only with the same key', async () => {
  const [{ text: key }, { text: otherKey }] = await Promise.all([pem('pkcs8'), pem('pkcs1')]);
  const start = new Date('2026-12-24T10:00:00Z');
  const after = (minutes: number) => new Date(start.getTime() + minutes * 60_000);

  const token = await appToken('1', key, start);

  expect(await appToken('1', key, after(4))).toBe(token);
  expect(await appToken('1', key, after(5))).not.toBe(token);
  expect(await appToken('2', key, after(5))).not.toBe(await appToken('1', key, after(5)));
  expect(await appToken('1', otherKey, start)).not.toBe(token);
});
