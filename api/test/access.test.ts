import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { createCode } from '../src/auth/codes';
import { removeSecondFactor } from '../src/auth/second-factor';
import { oneTimeCodes, sessions, users } from '../src/db/schema';
import { authenticatorCode } from '../src/security/authenticator';
import type { Services } from '../src/services';
import {
  addUser,
  Browser,
  captureResend,
  configureMail,
  createTestServices,
  type Mail,
  OTHER_PROOF,
  PASSWORD,
  PROOF,
} from './support';

let services: Services;
let clock: { now: Date };
let settled: () => Promise<unknown>;
let outbox: Mail[];
let browser: Browser;

const wait = (seconds: number) => {
  clock.now = new Date(clock.now.getTime() + seconds * 1000);
};
const lastCode = () => outbox.at(-1)?.code ?? '';
const appCode = (secret: string) =>
  authenticatorCode(secret, Math.floor(clock.now.getTime() / 30_000));

async function requestCode(identifier: string, on = browser) {
  const response = await on.post('/auth/code/request', { identifier });
  await settled();
  return response;
}

async function openByMail(username: string) {
  const other = new Browser(services);
  await requestCode(username, other);
  await other.post('/auth/code/login', { identifier: username, code: lastCode() });
  return other;
}

async function firstAccess(username: string, factor: 'app' | 'email') {
  await addUser(services, username);
  await requestCode(username);
  await browser.post('/auth/code/login', { identifier: username, code: lastCode() });
  await browser.put('/auth/password', PASSWORD);
  if (factor === 'email') {
    await browser.post('/auth/setup/email');
    return { secret: '', recoveryCodes: [] as string[] };
  }
  const { body } = await browser.post('/auth/setup/app');
  const activation = await browser.post('/auth/setup/app/activate', {
    code: await appCode(body.secret),
  });
  wait(60);
  return {
    secret: body.secret as string,
    recoveryCodes: activation.body.recoveryCodes as string[],
  };
}

beforeEach(async () => {
  ({ services, clock, settled } = await createTestServices(await createTestDatabase()));
  await configureMail(services);
  outbox = [];
  vi.stubGlobal('fetch', captureResend(outbox));
  browser = new Browser(services);
});

afterEach(() => vi.unstubAllGlobals());

describe('first access', () => {
  it('asks for a password and a second factor before opening', async () => {
    await addUser(services, 'ana');
    await requestCode('ANA@example.com');
    const login = await browser.post('/auth/code/login', { identifier: 'ana', code: lastCode() });

    expect(login.body).toEqual({ stage: 'setup' });
    expect(login.setCookie).toMatch(/^__Host-nexus=.+Path=\/.+HttpOnly; Secure; SameSite=Lax/);
    expect((await browser.get('/account')).status).toBe(403);
    expect((await browser.get('/auth/session')).body).toMatchObject({
      stage: 'setup',
      missing: { password: true, secondFactor: true },
      emailVerified: true,
    });

    expect((await browser.put('/auth/password', PASSWORD)).body).toEqual({ stage: 'setup' });
    const setup = await browser.post('/auth/setup/app');
    expect(setup.body.uri).toContain('otpauth://totp/Nexus:ana?secret=');
    const wrong = await browser.post('/auth/setup/app/activate', { code: '000000' });
    expect(wrong.body).toEqual({ code: 'invalidCode' });
    const activation = await browser.post('/auth/setup/app/activate', {
      code: await appCode(setup.body.secret),
    });

    expect(activation.body.stage).toBe('active');
    expect(new Set(activation.body.recoveryCodes).size).toBe(8);
    expect((await browser.get('/account')).body).toMatchObject({
      username: 'ana',
      secondFactor: 'app',
      recoveryCodesLeft: 8,
      recentlyVerified: true,
    });
    const [user] = await services.database.select().from(users);
    expect(user).toMatchObject({ status: 'active', lastAccessAt: clock.now });
  });

  it('only allows the email factor once the address is proven', async () => {
    const userId = await addUser(services, 'ana');
    const { code } = await createCode(services, userId, 'access', {
      minutes: 60,
      provesEmail: false,
    });
    await browser.post('/auth/code/login', { identifier: 'ana', code });

    expect((await browser.post('/auth/setup/email')).body).toEqual({ code: 'emailNotVerified' });
  });

  it('makes superadmins use the app', async () => {
    await addUser(services, 'ana', { role: 'superadmin' });
    await requestCode('ana');
    await browser.post('/auth/code/login', { identifier: 'ana', code: lastCode() });
    await browser.put('/auth/password', PASSWORD);

    expect((await browser.post('/auth/setup/email')).body).toEqual({ code: 'forbidden' });
  });

  it('works without email for a superadmin, who is never offered a mailed code', async () => {
    await configureMail(services);
    const id = await addUser(services, 'root', { role: 'superadmin', email: null });
    const { code } = await createCode(services, id, 'access', { minutes: 60, provesEmail: false });
    await browser.post('/auth/code/login', { identifier: 'root', code });
    await browser.put('/auth/password', PASSWORD);

    const login = { identifier: 'root', proof: PROOF };
    expect((await browser.post('/auth/password/login', login)).body).toEqual({ stage: 'setup' });
    const { body } = await browser.post('/auth/setup/app');
    const activation = await browser.post('/auth/setup/app/activate', {
      code: await appCode(body.secret),
    });
    expect(activation.body.stage).toBe('active');
    expect((await browser.get('/account')).body).toMatchObject({
      email: null,
      confirmationMethods: ['app', 'recovery'],
    });

    expect((await browser.post('/auth/password/login', login)).body).toEqual({
      stage: 'secondFactor',
    });
    expect((await browser.get('/auth/session')).body.methods).toEqual(['app', 'recovery']);
    expect((await browser.post('/auth/second-factor/email')).status).toBe(403);
    expect((await requestCode('root')).status).toBe(202);
    expect(outbox).toEqual([]);

    await removeSecondFactor(services.database, id);
    expect((await browser.post('/auth/password/login', login)).body).toEqual({ stage: 'setup' });
  });

  it('keeps the printed code when mail is not ready', async () => {
    const { services: unconfigured, settled: done } = await createTestServices(
      await createTestDatabase(),
    );
    const userId = await addUser(unconfigured, 'ana');
    const { code } = await createCode(unconfigured, userId, 'access', {
      minutes: 60,
      provesEmail: false,
    });
    const other = new Browser(unconfigured);
    await other.post('/auth/code/request', { identifier: 'ana' });
    await done();

    expect((await other.post('/auth/code/login', { identifier: 'ana', code })).status).toBe(200);
  });
});

describe('password', () => {
  it('needs a mailed code while there is no second factor', async () => {
    await firstAccess('ana', 'app');
    await removeSecondFactor(services.database, 'ana-id');
    const other = new Browser(services);
    const login = await other.post('/auth/password/login', { identifier: 'ana', proof: PROOF });

    expect(login.body).toEqual({ stage: 'secondFactor' });
    expect((await other.get('/auth/session')).body.methods).toEqual(['email']);
    expect((await other.post('/auth/setup/app')).status).toBe(403);
    await other.post('/auth/second-factor/email');
    const answer = { method: 'email', code: lastCode() };
    expect((await other.post('/auth/second-factor', answer)).body).toEqual({ stage: 'setup' });
    expect((await other.post('/auth/setup/app')).status).toBe(200);
  });

  it('needs the second factor and does not repeat an app code', async () => {
    const { secret } = await firstAccess('ana', 'app');
    const other = new Browser(services);
    const login = await other.post('/auth/password/login', { identifier: 'ana', proof: PROOF });

    expect(login.body).toEqual({ stage: 'secondFactor' });
    expect((await other.get('/account')).status).toBe(403);
    expect((await other.get('/auth/session')).body.methods).toEqual(['app', 'email', 'recovery']);
    const before = other.copy();
    const code = await appCode(secret);
    expect((await other.post('/auth/second-factor', { method: 'app', code })).body).toEqual({
      stage: 'active',
    });
    expect((await before.get('/auth/session')).status).toBe(401);

    const again = new Browser(services);
    await again.post('/auth/password/login', { identifier: 'ana', proof: PROOF });
    const repeated = await again.post('/auth/second-factor', { method: 'app', code });
    expect(repeated).toMatchObject({ status: 401, body: { code: 'invalidCode', attemptsLeft: 4 } });
  });

  it('uses each recovery code once', async () => {
    const { recoveryCodes } = await firstAccess('ana', 'app');
    const answer = { method: 'recovery', code: recoveryCodes[0]?.replace('-', '').toUpperCase() };
    for (const expected of [200, 401]) {
      const other = new Browser(services);
      await other.post('/auth/password/login', { identifier: 'ana', proof: PROOF });
      expect((await other.post('/auth/second-factor', answer)).status).toBe(expected);
    }
  });

  it('answers the same for known and unknown people', async () => {
    await firstAccess('ana', 'app');
    const other = new Browser(services, '198.51.100.7');
    for (const identifier of ['ana', 'nadie']) {
      const challenge = await other.post('/auth/password/challenge', { identifier });
      expect(challenge.body.salt).toHaveLength(24);
      const repeated = await other.post('/auth/password/challenge', { identifier });
      expect(repeated.body).toEqual(challenge.body);
      for (const attemptsLeft of [4, 3, 2, 1, 0]) {
        const login = await other.post('/auth/password/login', { identifier, proof: OTHER_PROOF });
        expect(login).toMatchObject({
          status: 401,
          body: { code: 'invalidCredentials', attemptsLeft },
        });
      }
      const blocked = await other.post('/auth/password/login', { identifier, proof: PROOF });
      expect(blocked).toMatchObject({
        status: 429,
        body: { code: 'tooManyAttempts', retryAfterSeconds: 900 },
      });
      expect((await requestCode(identifier, other)).status).toBe(202);
    }
    const elsewhere = new Browser(services);
    const login = await elsewhere.post('/auth/password/login', { identifier: 'ana', proof: PROOF });
    expect(login.status).toBe(200);
    wait(901);
    const later = await other.post('/auth/password/login', { identifier: 'ana', proof: PROOF });
    expect(later.status).toBe(200);
  });

  it('recovers with a code, closes every session and stops trusting that mailbox twice', async () => {
    await firstAccess('ana', 'app');
    const other = new Browser(services);
    await other.post('/auth/recovery/request', { identifier: 'ana' });
    await settled();
    await other.post('/auth/recovery/verify', { identifier: 'ana', code: lastCode() });
    const password = { ...PASSWORD, proof: OTHER_PROOF };
    expect((await other.put('/auth/password', password)).status).toBe(204);

    expect((await browser.get('/account')).status).toBe(401);
    expect((await other.get('/auth/session')).status).toBe(401);
    const old = await other.post('/auth/password/login', { identifier: 'ana', proof: PROOF });
    expect(old.status).toBe(401);
    await other.post('/auth/password/login', { identifier: 'ana', proof: OTHER_PROOF });
    expect((await other.get('/auth/session')).body.methods).toEqual(['app', 'recovery']);
    expect((await other.post('/auth/second-factor/email')).status).toBe(403);
  });
});

describe('email codes', () => {
  it('open directly only when email is the second factor', async () => {
    await firstAccess('ana', 'email');
    const other = new Browser(services);
    await requestCode('ana', other);
    expect(outbox.at(-1)).toMatchObject({
      to: 'ana@example.com',
      subject: 'Tu código para entrar',
      text: expect.stringContaining(
        'Caduca: A las 21:10\nDispositivo: iPhone, Safari\nLugar: Málaga',
      ),
    });
    const login = await other.post('/auth/code/login', { identifier: 'ana', code: lastCode() });
    expect(login.body).toEqual({ stage: 'active' });

    await firstAccess('leo', 'app');
    await requestCode('leo', other);
    const second = await other.post('/auth/code/login', { identifier: 'leo', code: lastCode() });
    expect(second.body).toEqual({ stage: 'secondFactor' });
    expect((await other.get('/auth/session')).body.methods).toEqual(['app', 'recovery']);
  });

  it('arrive as second factor after the password', async () => {
    await firstAccess('ana', 'email');
    const other = new Browser(services);
    await other.post('/auth/password/login', { identifier: 'ana', proof: PROOF });
    expect((await other.post('/auth/second-factor/email')).status).toBe(202);
    const answer = { method: 'email', code: lastCode() };
    expect((await other.post('/auth/second-factor', answer)).body).toEqual({ stage: 'active' });
  });

  it('expire, are used once and are not sent again at once', async () => {
    await addUser(services, 'ana');
    await requestCode('ana');
    await requestCode('ana');
    expect(outbox).toHaveLength(1);
    wait(46);
    await requestCode('ana');
    expect(outbox).toHaveLength(2);
    const login = { identifier: 'ana', code: lastCode() };
    expect((await browser.post('/auth/code/login', login)).status).toBe(200);
    expect((await browser.post('/auth/code/login', login)).status).toBe(401);

    wait(46);
    await requestCode('ana');
    wait(601);
    const expired = { identifier: 'ana', code: lastCode() };
    expect((await browser.post('/auth/code/login', expired)).status).toBe(401);
  });

  it('are limited per hour without telling who exists', async () => {
    await addUser(services, 'ana');
    for (let request = 0; request < 8; request++) {
      expect((await requestCode('ana')).status).toBe(202);
      expect((await requestCode('nadie')).status).toBe(202);
      wait(46);
    }
    expect(outbox).toHaveLength(5);
  });

  it('have their own limits, apart from the second factor', async () => {
    await firstAccess('ana', 'app');
    for (let visitor = 0; visitor < 25; visitor++) {
      const visitorBrowser = new Browser(services, `198.51.100.${visitor}`);
      for (let attempt = 0; attempt < 4; attempt++) {
        await visitorBrowser.post('/auth/code/login', { identifier: 'ana', code: '000000' });
      }
    }
    for (let request = 0; request < 6; request++) {
      wait(46);
      await requestCode('ana', new Browser(services, '198.51.100.99'));
    }
    const other = new Browser(services);
    const blocked = await other.post('/auth/code/login', { identifier: 'ana', code: lastCode() });
    expect(blocked.status).toBe(429);

    await other.post('/auth/password/login', { identifier: 'ana', proof: PROOF });
    await other.post('/auth/second-factor/email');
    const answer = { method: 'email', code: lastCode() };
    expect((await other.post('/auth/second-factor', answer)).body).toEqual({ stage: 'active' });
  });

  it('never reach disabled people', async () => {
    await addUser(services, 'ana', { status: 'disabled' });
    await requestCode('ana');
    expect(outbox).toHaveLength(0);
  });
});

describe('sessions', () => {
  it('are listed, closed and forgotten', async () => {
    await firstAccess('ana', 'email');
    const other = new Browser(services);
    await requestCode('ana', other);
    await other.post('/auth/code/login', { identifier: 'ana', code: lastCode() });

    const { body } = await browser.get('/account/sessions');
    expect(body).toHaveLength(2);
    const remote = body.find((session: { current: boolean }) => !session.current);
    expect(remote).toMatchObject({ device: 'iPhone, Safari', place: 'Málaga' });
    const request = { method: 'password', proof: PROOF, sessionId: remote.id };
    expect((await browser.post('/account/sessions/close', request)).body).toEqual({ closed: 1 });
    expect((await other.get('/account')).status).toBe(401);
    const abandoned = browser.copy();
    await browser.delete('/auth/session');
    expect((await abandoned.get('/account')).status).toBe(401);
    expect(await services.database.select().from(sessions)).toEqual([]);
  });

  it('stop working when the person is disabled or time runs out', async () => {
    await firstAccess('ana', 'email');
    wait(29 * 24 * 3600);
    expect((await browser.get('/account')).status).toBe(200);
    await services.database
      .update(users)
      .set({ status: 'disabled' })
      .where(eq(users.username, 'ana'));
    expect((await browser.get('/account')).status).toBe(401);
    await services.database.update(users).set({ status: 'active' });
    wait(31 * 24 * 3600);
    expect((await browser.get('/account')).status).toBe(401);
  });

  it('reject changes from other sites and malformed bodies', async () => {
    await firstAccess('ana', 'email');
    const forged = await browser.send('DELETE', '/auth/session', undefined, {
      origin: 'https://evil.example.com',
    });
    expect(forged.status).toBe(403);
    expect((await browser.get('/account')).status).toBe(200);
    expect((await browser.post('/auth/code/login', { identifier: 'ana', code: '12' })).status).toBe(
      400,
    );
    expect(
      (await browser.post('/auth/code/request', { identifier: 'a'.repeat(40_000) })).status,
    ).toBe(400);
  });
});

describe('account', () => {
  it('changes the password with the current one and closes the rest', async () => {
    await firstAccess('ana', 'email');
    const other = await openByMail('ana');
    const password = { ...PASSWORD, proof: OTHER_PROOF };

    const wrong = await browser.put('/account/password', { currentProof: OTHER_PROOF, password });
    expect(wrong.body).toEqual({ code: 'invalidCredentials', attemptsLeft: 4 });
    const right = await browser.put('/account/password', { currentProof: PROOF, password });
    expect(right.status).toBe(204);
    expect((await browser.get('/account')).status).toBe(200);
    expect((await other.get('/account')).status).toBe(401);
  });

  it('asks again after twelve hours for sensitive changes', async () => {
    const { secret } = await firstAccess('ana', 'app');
    expect((await browser.post('/account/recovery-codes')).body.recoveryCodes).toHaveLength(8);
    wait(12 * 3600);
    expect((await browser.get('/account')).body.recentlyVerified).toBe(false);
    const blocked = await browser.post('/account/recovery-codes');
    expect(blocked).toMatchObject({ status: 403, body: { code: 'confirmationRequired' } });

    const answer = { method: 'app', code: await appCode(secret) };
    expect((await browser.post('/account/confirmation', answer)).status).toBe(204);
    expect((await browser.post('/account/recovery-codes')).status).toBe(200);
  });

  it('keeps the current app until the new one is proven', async () => {
    const { secret } = await firstAccess('ana', 'app');
    const replacement = await browser.post('/account/second-factor/app');
    const answer = { method: 'app', code: await appCode(secret) };
    expect((await browser.post('/account/confirmation', answer)).status).toBe(204);

    wait(60);
    const activation = await browser.post('/account/second-factor/app/activate', {
      code: await appCode(replacement.body.secret),
    });
    expect(activation.status).toBe(200);
    wait(60);
    const old = { method: 'app', code: await appCode(secret) };
    expect((await browser.post('/account/confirmation', old)).status).toBe(401);
  });

  it('closes the rest when the second factor changes', async () => {
    await firstAccess('ana', 'email');
    const beforeApp = await openByMail('ana');
    expect((await beforeApp.get('/account')).status).toBe(200);

    const { secret } = (await browser.post('/account/second-factor/app')).body;
    const wrong = await browser.post('/account/second-factor/app/activate', { code: '000000' });
    expect(wrong.status).toBe(401);
    expect((await beforeApp.get('/account')).status).toBe(200);
    const code = await appCode(secret);
    await browser.post('/account/second-factor/app/activate', { code });
    expect((await beforeApp.get('/account')).status).toBe(401);

    wait(60);
    const beforeEmail = await openByMail('ana');
    const answer = { method: 'app', code: await appCode(secret) };
    await beforeEmail.post('/auth/second-factor', answer);
    expect((await beforeEmail.get('/account')).status).toBe(200);
    expect((await browser.post('/account/second-factor/email')).status).toBe(204);
    expect((await beforeEmail.get('/account')).status).toBe(401);
    expect((await browser.get('/account')).status).toBe(200);
  });

  it('stores nothing readable', async () => {
    const { secret } = await firstAccess('ana', 'app');
    await requestCode('ana', new Browser(services));
    const stored = JSON.stringify([
      await services.database.query.authenticatorApps.findMany(),
      await services.database.query.passwords.findMany(),
      await services.database.query.recoveryCodes.findMany(),
      await services.database.query.mailSettings.findMany(),
      await services.database.select().from(oneTimeCodes),
      await services.database.select().from(sessions),
    ]);
    for (const value of [secret, PROOF, lastCode(), 're_demo']) expect(stored).not.toContain(value);
  });
});
