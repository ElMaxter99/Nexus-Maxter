import { beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase } from '#test-database';
import { savePassword } from '../src/auth/passwords';
import { activateApp, startApp } from '../src/auth/second-factor';
import { findUser } from '../src/auth/users';
import { users } from '../src/db/schema';
import { authenticatorCode } from '../src/security/authenticator';
import type { Services } from '../src/services';
import { addUser, type Browser, createTestServices, PASSWORD, PROOF, signIn } from './support';

const DAY = 86_400_000;

let services: Services;
let clock: { now: Date };
let browser: Browser;
const secrets = new Map<string, string>();

const enter = (username: string) =>
  browser.post('/auth/password/login', { identifier: username, proof: PROOF });
const accounts = async () =>
  (await browser.get('/auth/accounts')).body.map(({ username }: { username: string }) => username);
const current = async () => (await browser.get('/auth/session')).body.user?.username;

async function prepare(username: string) {
  await savePassword(services, `${username}-id`, PASSWORD, { resetByEmail: false });
  const found = await findUser(services.database, username);
  if (!found) throw new Error('No user');
  const { secret } = await startApp(services, found.user);
  secrets.set(username, secret);
  await activateApp(services, `${username}-id`, await appCode(secret));
}

const appCode = (secret: string) =>
  authenticatorCode(secret, Math.floor(clock.now.getTime() / 30_000));

async function add(username: string) {
  clock.now = new Date(clock.now.getTime() + 30_000);
  await enter(username);
  const code = await appCode(secrets.get(username) ?? '');
  const { body } = await browser.post('/auth/second-factor', { method: 'app', code });
  expect(body).toEqual({ stage: 'active' });
}

beforeEach(async () => {
  ({ services, clock } = await createTestServices(await createTestDatabase()));
  browser = await signIn(services, 'ana');
  await addUser(services, 'admin', { role: 'superadmin', status: 'active' });
  await prepare('ana');
  await prepare('admin');
});

describe('several accounts on one device', () => {
  it('keeps the open account when another one signs in', async () => {
    await add('admin');

    expect(await current()).toBe('admin');
    expect(await accounts()).toEqual(['admin', 'ana']);
    expect((await browser.get('/admin/users')).status).toBe(200);
  });

  it('switches back and forth without credentials', async () => {
    await add('admin');

    expect((await browser.post('/auth/accounts/switch', { username: 'ana' })).status).toBe(204);
    expect(await current()).toBe('ana');
    expect((await browser.get('/admin/users')).status).toBe(403);
    await browser.post('/auth/accounts/switch', { username: 'admin' });
    expect(await current()).toBe('admin');
    expect(await accounts()).toEqual(['admin', 'ana']);
  });

  it('does not switch to an account that has not signed in here', async () => {
    const { status, body } = await browser.post('/auth/accounts/switch', { username: 'admin' });
    expect([status, body]).toEqual([404, { code: 'notFound' }]);
    expect(await current()).toBe('ana');
  });

  it('asks for the second factor before adding the account', async () => {
    expect((await enter('admin')).body).toEqual({ stage: 'secondFactor' });

    expect((await browser.get('/admin/users')).status).toBe(403);
    expect(await accounts()).toEqual(['ana']);
    await browser.delete('/auth/session');
    expect(await current()).toBe('ana');
  });

  it('returns to the open account when a half-finished one is abandoned by switching', async () => {
    await enter('admin');

    await browser.post('/auth/accounts/switch', { username: 'ana' });
    expect(await accounts()).toEqual(['ana']);
    expect(await current()).toBe('ana');
  });

  it('replaces the session of an account that signs in again', async () => {
    await add('admin');
    await add('ana');

    expect(await accounts()).toEqual(['ana', 'admin']);
    expect((await browser.get('/account/sessions')).body).toHaveLength(1);
  });

  it('leaves the current account and stays in the other', async () => {
    await add('admin');
    const before = browser.copy();

    await browser.delete('/auth/session');
    expect(await current()).toBe('ana');
    expect(await accounts()).toEqual(['ana']);
    expect((await before.get('/account')).status).toBe(401);
  });

  it('removes another account and closes its session', async () => {
    await add('admin');
    const before = browser.copy();

    expect((await browser.delete('/auth/accounts/ana')).status).toBe(204);
    expect(await accounts()).toEqual(['admin']);
    await before.delete('/auth/session');
    expect((await before.get('/auth/session')).status).toBe(401);
  });

  it('leaves all of them at once', async () => {
    await add('admin');
    const before = browser.copy();

    await browser.delete('/auth/accounts');
    expect((await browser.get('/auth/session')).status).toBe(401);
    expect((await before.get('/auth/session')).status).toBe(401);
  });

  it('forgets the expired and the suspended ones', async () => {
    await add('admin');
    await services.database.update(users).set({ status: 'disabled' });
    expect(await accounts()).toEqual([]);
    await services.database.update(users).set({ status: 'active' });
    clock.now = new Date(clock.now.getTime() + 31 * DAY);
    expect(await accounts()).toEqual([]);
    expect((await browser.get('/auth/session')).status).toBe(401);
  });

  it('keeps the tokens out of reach of the page', async () => {
    await add('admin');
    const { setCookie } = await browser.post('/auth/accounts/switch', { username: 'ana' });
    const cookies = setCookie?.split(/, (?=__Host)/) ?? [];
    expect(cookies).toHaveLength(2);
    for (const cookie of cookies) {
      expect(cookie).toMatch(/^__Host-nexus/);
      expect(cookie).toContain('HttpOnly');
      expect(cookie).toContain('Secure');
      expect(cookie).toContain('SameSite=Lax');
    }
  });
});
