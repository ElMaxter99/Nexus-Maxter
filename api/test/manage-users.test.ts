import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { savePassword } from '../src/auth/passwords';
import { openSession } from '../src/auth/sessions';
import { passwords } from '../src/db/schema';
import type { Services } from '../src/services';
import {
  Browser,
  captureResend,
  configureMail,
  createTestServices,
  type Mail,
  OTHER_PROOF,
  PASSWORD,
  PROOF,
  signIn,
} from './support';

let services: Services;
let clock: { now: Date };
let admin: Browser;
let ana: Browser;
let settled: () => Promise<unknown>;
let outbox: Mail[];

const TEMPORARY = { salt: btoa('t'.repeat(16)), proof: OTHER_PROOF };
const temporary = { password: TEMPORARY, mustChange: true, closeSessions: true };
const later = (hours: number) => {
  clock.now = new Date(clock.now.getTime() + hours * 3600_000);
};

async function openAs(id: string) {
  const { token } = await openSession(services, id, 'active', 'password', {
    device: 'Windows, Edge',
    place: 'Madrid',
  });
  const browser = new Browser(services);
  browser.useToken(token);
  return browser;
}

async function logIn(proof: string) {
  const browser = new Browser(services);
  const { status, body } = await browser.post('/auth/password/login', {
    identifier: 'ana',
    proof,
  });
  return { browser, status, body };
}

async function signInWithFactor(proof: string) {
  const access = await logIn(proof);
  await access.browser.post('/auth/second-factor/email');
  await settled();
  await access.browser.post('/auth/second-factor', { method: 'email', code: outbox.at(-1)?.code });
  return access;
}

beforeEach(async () => {
  ({ services, clock, settled } = await createTestServices(await createTestDatabase()));
  admin = await signIn(services, 'root', 'superadmin');
  ana = await signIn(services, 'ana');
  await savePassword(services, 'ana-id', PASSWORD, { resetByEmail: false });
  await configureMail(services);
  outbox = [];
  vi.stubGlobal('fetch', captureResend(outbox));
});

afterEach(() => vi.unstubAllGlobals());

describe('sessions of a user', () => {
  it('are listed and counted', async () => {
    await openAs('ana-id');
    const { body } = await admin.get('/admin/users/ana-id/sessions');
    expect(body).toHaveLength(2);
    expect(body[0]).toEqual({
      id: expect.any(String),
      device: expect.any(String),
      place: null,
      lastSeenAt: expect.any(String),
    });
    expect((await admin.get('/admin/users')).body).toMatchObject([
      { username: 'ana', sessions: 2, mustChangePassword: false },
      { username: 'root', sessions: 1, mustChangePassword: false },
    ]);
  });

  it('are closed one by one or all at once', async () => {
    await openAs('ana-id');
    const path = '/admin/users/ana-id/sessions';
    const [first] = (await admin.get(path)).body;
    expect((await admin.post(`${path}/close`, { sessionId: first.id })).body).toEqual({
      closed: 1,
    });
    await openAs('ana-id');
    expect((await admin.post(`${path}/close`, {})).body).toEqual({ closed: 2 });
    expect((await ana.get('/account')).status).toBe(401);
    expect((await admin.get('/account')).status).toBe(200);
  });

  it('are out of reach for a user, oneself and an old confirmation', async () => {
    expect((await ana.get('/admin/users/root-id/sessions')).status).toBe(403);
    expect((await ana.post('/admin/users/root-id/sessions/close', {})).status).toBe(403);
    expect((await admin.post('/admin/users/root-id/sessions/close', {})).status).toBe(403);
    later(13);
    expect((await admin.post('/admin/users/ana-id/sessions/close', {})).body).toEqual({
      code: 'confirmationRequired',
    });
  });
});

describe('a temporary password', () => {
  it('replaces the current one and has to be changed to get in', async () => {
    const changed = await admin.put('/admin/users/ana-id/password', temporary);
    expect(changed.body.password).toMatchObject({
      mustChange: true,
      expiresAt: '2026-12-24T20:00:00.000Z',
    });
    expect((await ana.get('/account')).status).toBe(401);
    expect((await logIn(PROOF)).status).toBe(401);

    const { browser } = await signInWithFactor(OTHER_PROOF);
    expect((await browser.get('/auth/session')).body.stage).toBe('changePassword');
    expect((await browser.get('/account')).status).toBe(403);
    expect((await browser.put('/auth/password', PASSWORD)).body).toEqual({ stage: 'active' });
    expect((await browser.get('/account')).status).toBe(200);
    expect((await admin.get('/admin/users/ana-id')).body.password).toMatchObject({
      mustChange: false,
      expiresAt: null,
    });
  });

  it('stops working after a day', async () => {
    await admin.put('/admin/users/ana-id/password', temporary);
    later(25);
    expect((await logIn(OTHER_PROOF)).body).toMatchObject({ code: 'invalidCredentials' });
  });

  it('does not expire when it can be kept', async () => {
    const kept = { ...temporary, mustChange: false };
    await admin.put('/admin/users/ana-id/password', kept);
    later(25);
    const { browser } = await signInWithFactor(OTHER_PROOF);
    expect((await browser.get('/account')).status).toBe(200);
  });

  it('can leave the sessions open and is not for oneself or someone suspended', async () => {
    const quiet = { ...temporary, closeSessions: false };
    expect((await admin.put('/admin/users/ana-id/password', quiet)).status).toBe(200);
    expect((await ana.get('/account')).status).toBe(200);
    expect((await admin.put('/admin/users/root-id/password', temporary)).status).toBe(403);
    await admin.post('/admin/users/ana-id/disable');
    expect((await admin.put('/admin/users/ana-id/password', temporary)).status).toBe(403);
  });
});

describe('a required password change', () => {
  const path = '/admin/users/ana-id/password/change-required';

  it('waits for the next access and closes the other sessions once done', async () => {
    expect((await admin.put(path, { required: true })).body.password.mustChange).toBe(true);
    expect((await ana.get('/account')).status).toBe(200);

    const { browser } = await signInWithFactor(PROOF);
    expect((await browser.put('/auth/password', TEMPORARY)).body).toEqual({ stage: 'active' });
    expect((await ana.get('/account')).status).toBe(401);
    expect((await logIn(PROOF)).status).toBe(401);
  });

  it('can be withdrawn and needs a password', async () => {
    await admin.put(path, { required: true });
    await admin.put(path, { required: false });
    const { browser } = await signInWithFactor(PROOF);
    expect((await browser.get('/auth/session')).body.stage).toBe('active');
    expect(
      (await admin.put('/admin/users/nadie/password/change-required', { required: true })).status,
    ).toBe(404);
  });
});

describe('a mail to change the password', () => {
  const path = '/admin/users/ana-id/password/mail';

  it('keeps the current password until a new one is chosen', async () => {
    expect((await admin.post(path, { closeSessions: false })).status).toBe(200);
    expect((await ana.get('/account')).status).toBe(200);
    expect((await logIn(PROOF)).status).toBe(200);
    expect(outbox.at(-1)?.subject).toBe('Cambia tu contraseña');

    later(23);
    const browser = new Browser(services);
    const code = outbox.at(-1)?.code;
    const answer = await browser.post('/auth/recovery/verify', { identifier: 'ana', code });
    expect(answer.body).toEqual({ stage: 'newPassword' });
    await browser.put('/auth/password', TEMPORARY);
    expect((await logIn(PROOF)).status).toBe(401);
    expect((await logIn(OTHER_PROOF)).status).toBe(200);
  });

  it('closes the sessions when asked', async () => {
    await admin.post(path, { closeSessions: true });
    expect((await ana.get('/account')).status).toBe(401);
  });

  it('changes nothing when it cannot be sent', async () => {
    vi.stubGlobal('fetch', captureResend([], { status: 403, name: 'validation_error' }));
    expect((await admin.post(path, { closeSessions: true })).status).toBe(502);
    expect((await ana.get('/account')).status).toBe(200);
  });

  it('is an invitation without a password, and nothing when suspended', async () => {
    await services.database.delete(passwords);
    await admin.post(path, { closeSessions: false });
    expect(outbox.at(-1)?.subject).toBe('Ya tienes acceso a Nexus');
    await admin.post('/admin/users/ana-id/disable');
    expect((await admin.post(path, { closeSessions: false })).status).toBe(403);
  });
});

describe('a suspended account', () => {
  it('is only told to who knows the password', async () => {
    await admin.post('/admin/users/ana-id/disable');
    expect((await logIn(PROOF)).body).toEqual({ code: 'accountSuspended' });
    expect((await logIn(OTHER_PROOF)).body).toMatchObject({ code: 'invalidCredentials' });
    await admin.post('/admin/users/ana-id/enable');
    expect((await logIn(PROOF)).status).toBe(200);
  });
});
