import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import type { Services } from '../src/services';

import {
  type Browser,
  captureResend,
  configureMail,
  createTestServices,
  type Mail,
  signIn,
} from './support';

const sensitive = [
  ['PUT', '/setup/secrets'],
  ['POST', '/setup/branch'],
  ['POST', '/setup/pull-request'],
  ['POST', '/projects/shop/components'],
  ['DELETE', '/projects/shop'],
  ['DELETE', '/components/api'],
  ['POST', '/components/api/auto-deploy/resume'],
  ['POST', '/connections/github/authorization'],
  ['POST', '/connections/vercel/authorization'],
  ['POST', '/connections/github'],
  ['POST', '/connections/vercel'],
  ['PUT', '/connections/vercel/token'],
  ['PUT', '/connections/render'],
  ['PUT', '/connections/npm'],
  ['DELETE', '/connections/render'],
  ['DELETE', '/connections/npm/ana'],
] as const;

let services: Services;
let clock: { now: Date };
let outbox: Mail[];
let ana: Browser;

beforeEach(async () => {
  ({ services, clock } = await createTestServices(await createTestDatabase()));
  await configureMail(services);
  outbox = [];
  vi.stubGlobal('fetch', captureResend(outbox));
  ana = await signIn(services, 'ana');
  clock.now = new Date(clock.now.getTime() + 13 * 3600_000);
});

afterEach(() => vi.unstubAllGlobals());

describe('an old session', () => {
  it.each(sensitive)('confirms who it is before %s %s', async (method, path) => {
    expect(await ana.send(method, path, {})).toMatchObject({
      status: 403,
      body: { code: 'confirmationRequired' },
    });

    await ana.post('/account/confirmation/email');
    await ana.post('/account/confirmation', { method: 'email', code: outbox.at(-1)?.code });

    expect((await ana.send(method, path, {})).body?.code).not.toBe('confirmationRequired');
  });

  describe('that sends who it is with the action', () => {
    const remove = (identity: object) =>
      ana.send('DELETE', '/projects/shop', undefined, { 'x-identity': JSON.stringify(identity) });

    it('needs nothing else', async () => {
      await ana.post('/account/confirmation/email');
      const code = outbox.at(-1)?.code;
      expect(await remove({ method: 'email', code })).toMatchObject({
        status: 404,
        body: { code: 'notFound' },
      });
      expect((await ana.delete('/projects/shop')).body.code).toBe('notFound');
    });

    it('does nothing with a wrong answer, however recent the last one is', async () => {
      const wrong = { status: 401, body: { code: 'invalidCode', reason: 'identity' } };
      await ana.post('/account/confirmation/email');
      const code = outbox.at(-1)?.code;
      const other = code === '000000' ? '000001' : '000000';
      expect(await remove({ method: 'email', code: other })).toMatchObject(wrong);
      expect((await ana.delete('/projects/shop')).body.code).toBe('confirmationRequired');
      expect((await remove({ method: 'email', code })).body.code).toBe('notFound');
      expect(await remove({ method: 'email', code })).toMatchObject(wrong);
      expect((await remove({ method: 'other' })).body).toEqual({
        code: 'invalidRequest',
        reason: 'identity',
      });
    });

    it('needs a session', async () => {
      ana.useToken('unknown');
      expect((await remove({ method: 'email', code: '000000' })).body.code).toBe('signedOut');
    });
  });

  it('still reads and organizes projects', async () => {
    expect((await ana.get('/projects')).status).toBe(200);
    expect((await ana.get('/connections')).status).toBe(200);
    expect((await ana.post('/projects', { name: 'Tienda' })).status).toBe(201);
  });
});
