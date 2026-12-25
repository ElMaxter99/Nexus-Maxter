import { beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase } from '#test-database';
import { savePassword } from '../src/auth/passwords';
import { openSession } from '../src/auth/sessions';
import type { Services } from '../src/services';
import { SoftwarePasskey } from './software-passkey';
import { Browser, createTestServices, OTHER_PROOF, PASSWORD, PROOF, signIn } from './support';

let services: Services;
let clock: { now: Date };
let owner: Browser;
let computer: Browser;
let tablet: Browser;

const byPassword = { method: 'password', proof: PROOF };
const statuses = async (...browsers: Browser[]) =>
  Promise.all(browsers.map(async (browser) => (await browser.get('/account')).status));

async function openElsewhere() {
  const { token } = await openSession(services, 'ana-id', 'active', 'password', {
    device: 'Windows, Edge',
    place: null,
  });
  const browser = new Browser(services);
  browser.useToken(token);
  return browser;
}

async function idOf(browser: Browser): Promise<string> {
  const { body } = await browser.get('/account/sessions');
  return body.find(({ current }: { current: boolean }) => current).id;
}

async function addPasskey() {
  const device = await SoftwarePasskey.create();
  const { body } = await owner.post('/account/passkeys/options');
  await owner.post('/account/passkeys', await device.register(body.challenge));
  return device;
}

beforeEach(async () => {
  ({ services, clock } = await createTestServices(await createTestDatabase()));
  owner = await signIn(services, 'ana');
  await savePassword(services, 'ana-id', PASSWORD, { resetByEmail: false });
  computer = await openElsewhere();
  tablet = await openElsewhere();
});

describe('closing sessions', () => {
  it('closes the rest with the password and keeps this one', async () => {
    const stranger = await signIn(services, 'leo');

    expect(await owner.post('/account/sessions/close', byPassword)).toMatchObject({
      status: 200,
      body: { closed: 2 },
    });
    expect(await statuses(owner, computer, tablet, stranger)).toEqual([200, 401, 401, 200]);
    expect((await computer.get('/account')).body).toEqual({ code: 'signedOut' });
  });

  it('closes the rest with a passkey, whose answer works once', async () => {
    const device = await addPasskey();
    const { body } = await owner.post('/account/confirmation/passkey/options');
    const request = { method: 'passkey', answer: await device.sign(body.challenge) };

    expect((await owner.post('/account/sessions/close', request)).body).toEqual({ closed: 2 });
    const another = await openElsewhere();
    expect((await owner.post('/account/sessions/close', request)).status).toBe(401);
    expect(await statuses(owner, another)).toEqual([200, 200]);
  });

  it('closes a single session and accepts one that is already gone', async () => {
    const request = { ...byPassword, sessionId: await idOf(computer) };

    expect((await owner.post('/account/sessions/close', request)).body).toEqual({ closed: 1 });
    expect(await statuses(owner, computer, tablet)).toEqual([200, 401, 200]);
    expect((await owner.post('/account/sessions/close', request)).body).toEqual({ closed: 0 });
  });

  it('does not count the sessions that had already expired', async () => {
    clock.now = new Date(clock.now.getTime() + 31 * 24 * 60 * 60_000);
    const { token } = await openSession(services, 'ana-id', 'active', 'password', {
      device: 'Mac, Chrome',
      place: null,
    });
    owner.useToken(token);
    await openElsewhere();

    expect((await owner.post('/account/sessions/close', byPassword)).body).toEqual({ closed: 1 });
  });

  it('closes nothing without a valid proof, even right after signing in', async () => {
    expect((await owner.post('/account/sessions/close', {})).status).toBe(400);
    expect(
      (await owner.post('/account/sessions/close', { method: 'password', proof: OTHER_PROOF }))
        .body,
    ).toEqual({ code: 'invalidCredentials', attemptsLeft: 4 });
    expect(await statuses(owner, computer, tablet)).toEqual([200, 200, 200]);
  });

  it('locks after too many wrong passwords', async () => {
    const wrong = { method: 'password', proof: OTHER_PROOF };
    for (let attempt = 0; attempt < 5; attempt++) {
      await owner.post('/account/sessions/close', wrong);
    }

    expect(await owner.post('/account/sessions/close', byPassword)).toMatchObject({
      status: 429,
      body: { code: 'tooManyAttempts' },
    });
  });

  it('never touches the sessions of someone else nor its own', async () => {
    const stranger = await signIn(services, 'leo');
    const foreign = { ...byPassword, sessionId: await idOf(stranger) };
    const own = { ...byPassword, sessionId: await idOf(owner) };

    expect((await owner.post('/account/sessions/close', foreign)).body).toEqual({ closed: 0 });
    expect((await owner.post('/account/sessions/close', own)).status).toBe(400);
    expect(await statuses(owner, stranger)).toEqual([200, 200]);
  });
});
