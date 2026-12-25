import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { savePassword } from '../src/auth/passwords';
import { openSession } from '../src/auth/sessions';
import { users } from '../src/db/schema';
import type { Services } from '../src/services';
import {
  addUser,
  Browser,
  captureResend,
  configureMail,
  createTestServices,
  type Mail,
  PASSWORD,
} from './support';

let services: Services;
let clock: { now: Date };
let settled: () => Promise<unknown>;
let outbox: Mail[];

async function signedIn(username: string, role: 'user' | 'superadmin') {
  const id = await addUser(services, username, { role, status: 'active', secondFactor: 'email' });
  await savePassword(services, id, PASSWORD, { resetByEmail: false });
  const browser = new Browser(services);
  const device = { device: 'Mac, Chrome', place: null };
  const { token } = await openSession(services, id, 'active', 'password', device);
  browser.useToken(token);
  return browser;
}

beforeEach(async () => {
  ({ services, clock, settled } = await createTestServices(await createTestDatabase()));
  outbox = [];
  vi.stubGlobal('fetch', captureResend(outbox));
});

afterEach(() => vi.unstubAllGlobals());

describe('users', () => {
  it('are only for the superadmin', async () => {
    const ana = await signedIn('ana', 'user');
    expect((await ana.get('/admin/users')).status).toBe(403);
    expect((await ana.get('/admin/mail')).status).toBe(403);
    expect((await new Browser(services).get('/admin/users')).status).toBe(401);
  });

  it('are invited by email and can enter with that code', async () => {
    const admin = await signedIn('root', 'superadmin');
    const invitation = { username: 'Lucia', email: 'Lucia@Example.com', role: 'user' };
    expect((await admin.post('/admin/users', invitation)).body).toEqual({
      code: 'mailNotConfigured',
    });
    await configureMail(services);
    const created = await admin.post('/admin/users', invitation);

    expect(created).toMatchObject({ status: 201, body: { username: 'lucia', status: 'invited' } });
    expect(created.body).not.toHaveProperty('emailVerifiedAt');
    expect(outbox[0]).toMatchObject({
      to: 'lucia@example.com',
      subject: 'Ya tienes acceso a Nexus',
      text: expect.stringContaining('Usuario: lucia\nCaduca: Mañana, 21:00'),
    });
    const browser = new Browser(services);
    const login = await browser.post('/auth/code/login', {
      identifier: 'lucia',
      code: outbox[0]?.code,
    });
    expect(login.body).toEqual({ stage: 'setup' });
    expect((await admin.post('/admin/users', invitation)).body).toEqual({ code: 'emailTaken' });
    const sameName = { ...invitation, email: 'otra@example.com' };
    expect((await admin.post('/admin/users', sameName)).body).toEqual({ code: 'usernameTaken' });
  });

  it('keep the way in of someone without email', async () => {
    const admin = await signedIn('root', 'superadmin');
    await configureMail(services);
    const id = await addUser(services, 'eva', {
      role: 'superadmin',
      status: 'active',
      secondFactor: 'app',
      email: null,
    });
    const mail = await admin.post(`/admin/users/${id}/password/mail`, { closeSessions: false });
    expect(mail.status).toBe(403);
    expect((await admin.post(`/admin/users/${id}/reset-second-factor`)).status).toBe(403);
    expect((await admin.get(`/admin/users/${id}`)).body.secondFactor).toBe('app');
  });

  it('are not left half created when the invitation fails', async () => {
    const admin = await signedIn('root', 'superadmin');
    await configureMail(services);
    vi.stubGlobal('fetch', captureResend([], { status: 403, name: 'validation_error' }));
    const response = await admin.post('/admin/users', {
      username: 'lucia',
      email: 'lucia@example.com',
      role: 'user',
    });

    expect(response).toMatchObject({
      status: 502,
      body: { code: 'mailRejected', reason: 'sender' },
    });
    expect((await admin.get('/admin/users')).body).toHaveLength(1);
  });

  it('can be reset, disabled and enabled, but never oneself', async () => {
    const admin = await signedIn('root', 'superadmin');
    const ana = await signedIn('ana', 'user');
    await configureMail(services);

    expect((await admin.post('/admin/users/ana-id/reset-second-factor')).body.secondFactor).toBe(
      null,
    );
    expect((await ana.get('/account')).status).toBe(401);
    const mail = { closeSessions: false };
    expect((await admin.post('/admin/users/ana-id/password/mail', mail)).status).toBe(200);
    expect((await admin.post('/admin/users/ana-id/disable')).body.status).toBe('disabled');
    const login = { identifier: 'ana', code: outbox.at(-1)?.code };
    expect((await new Browser(services).post('/auth/code/login', login)).status).toBe(401);
    expect((await admin.post('/admin/users/ana-id/enable')).body.status).toBe('active');
    expect((await admin.post('/admin/users/root-id/disable')).status).toBe(403);
    expect((await admin.post('/admin/users/nadie/disable')).status).toBe(404);
  });

  it('need a recent confirmation to be changed', async () => {
    const admin = await signedIn('root', 'superadmin');
    await signedIn('ana', 'user');
    await configureMail(services);
    clock.now = new Date(clock.now.getTime() + 13 * 3600_000);

    expect((await admin.get('/admin/users')).status).toBe(200);
    const blocked = await admin.post('/admin/users/ana-id/disable');
    expect(blocked.body).toEqual({ code: 'confirmationRequired' });
    await admin.post('/account/confirmation/email');
    await admin.post('/account/confirmation', { method: 'email', code: outbox.at(-1)?.code });
    expect((await admin.post('/admin/users/ana-id/disable')).status).toBe(200);
    await settled();
  });
});

describe('mail settings', () => {
  it('are tested, saved and shown without the secret', async () => {
    const admin = await signedIn('root', 'superadmin');
    const settings = { provider: 'resend', sender: 'nexus@example.com', token: 're_demo' };
    expect((await admin.get('/admin/mail')).body).toBeNull();
    expect((await admin.post('/admin/mail/test', settings)).status).toBe(204);
    expect(outbox[0]).toMatchObject({ to: 'root@example.com', subject: 'Correo de prueba' });
    expect((await admin.get('/admin/mail')).body).toBeNull();

    const saved = await admin.put('/admin/mail', settings);
    expect(saved.body).toEqual({ provider: 'resend', sender: 'nexus@example.com' });
    const { token: _, ...withoutToken } = settings;
    const update = { ...withoutToken, sender: 'avisos@example.com' };
    expect((await admin.put('/admin/mail', update)).status).toBe(200);
    expect((await admin.post('/admin/mail/test', update)).status).toBe(204);
  });

  it('are tested on the sender when the superadmin has no email', async () => {
    const admin = await signedIn('root', 'superadmin');
    await services.database.update(users).set({ email: null });
    const settings = { provider: 'resend', sender: 'nexus@example.com', token: 're_demo' };
    expect((await admin.post('/admin/mail/test', settings)).status).toBe(204);
    expect(outbox[0]?.to).toBe('nexus@example.com');
  });

  it('do not lend a stored password to another server', async () => {
    const admin = await signedIn('root', 'superadmin');
    const { password, ...account } = {
      provider: 'smtp',
      sender: 'nexus@example.com',
      host: 'smtp.example.com',
      port: 587,
      encryption: 'starttls',
      username: 'nexus',
      password: 'demo',
    };
    expect((await admin.put('/admin/mail', { ...account, password })).body).toEqual(account);
    expect((await admin.put('/admin/mail', { ...account, port: 2525 })).status).toBe(200);
    const moved = { ...account, host: 'smtp.evil.example.com' };
    expect((await admin.put('/admin/mail', moved)).status).toBe(400);
  });
});
