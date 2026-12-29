import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase } from '#test-database';
import {
  passkeyChallenges,
  passkeys,
  passwords,
  pushDevices,
  sessions,
  users,
} from '../src/db/schema';
import type { Services } from '../src/services';
import { SoftwarePasskey } from './software-passkey';
import { Browser, createTestServices, PASSWORD, signIn } from './support';

let services: Services;
let clock: { now: Date };
let owner: Browser;
let device: SoftwarePasskey;

const wait = (minutes: number) => {
  clock.now = new Date(clock.now.getTime() + minutes * 60_000);
};

async function register(browser = owner, passkey = device) {
  const { body } = await browser.post('/account/passkeys/options');
  return browser.post('/account/passkeys', await passkey.register(body.challenge));
}

async function challengeFor(browser: Browser): Promise<string> {
  return (await browser.post('/auth/passkey/options')).body.challenge;
}

async function givePassword(userId: string) {
  await services.database.insert(passwords).values({
    userId,
    salt: PASSWORD.salt,
    verifier: 'unused',
    resetByEmail: false,
    updatedAt: clock.now,
  });
}

beforeEach(async () => {
  ({ services, clock } = await createTestServices(await createTestDatabase()));
  owner = await signIn(services, 'ana');
  await givePassword('ana-id');
  device = await SoftwarePasskey.create();
});

describe('managing passkeys', () => {
  it('asks the device for a discoverable and verified passkey', async () => {
    await register();
    const { body } = await owner.post('/account/passkeys/options');

    expect(body).toMatchObject({
      rp: { id: 'nexus.example.com', name: 'Nexus' },
      user: { name: 'ana' },
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      excludeCredentials: [{ id: device.id, transports: ['internal', 'hybrid'] }],
    });
  });

  it('names, lists, renames and removes them', async () => {
    const created = await register();
    expect(created).toMatchObject({
      status: 201,
      body: { id: device.id, name: 'Llavero de iCloud', kind: 'phone', lastUsedAt: null },
    });

    await owner.put(`/account/passkeys/${device.id}`, { name: ' Mi iPhone ' });
    expect((await owner.get('/account/passkeys')).body).toMatchObject([{ name: 'Mi iPhone' }]);

    expect((await owner.delete(`/account/passkeys/${device.id}`)).status).toBe(204);
    expect((await owner.get('/account/passkeys')).body).toEqual([]);
  });

  it('needs a recent confirmation to add or remove', async () => {
    await register();
    wait(13 * 60);

    const denied = { status: 403, body: { code: 'confirmationRequired' } };
    expect(await owner.post('/account/passkeys/options')).toMatchObject(denied);
    expect(await owner.delete(`/account/passkeys/${device.id}`)).toMatchObject(denied);
  });

  it('keeps each account apart', async () => {
    await register();
    const other = await signIn(services, 'leo');

    expect((await other.get('/account/passkeys')).body).toEqual([]);
    expect((await other.put(`/account/passkeys/${device.id}`, { name: 'x' })).status).toBe(404);
    expect((await other.delete(`/account/passkeys/${device.id}`)).status).toBe(404);
    expect((await register(other)).body).toEqual({ code: 'alreadyDone' });
  });

  it('rejects a challenge given to someone else', async () => {
    const other = await signIn(services, 'leo');
    const { body } = await owner.post('/account/passkeys/options');
    const answer = await device.register(body.challenge);

    expect((await other.post('/account/passkeys', answer)).body).toEqual({
      code: 'passkeyRejected',
    });
  });

  it('rejects a device that did not verify its owner', async () => {
    const { body } = await owner.post('/account/passkeys/options');
    const answer = await device.register(body.challenge, { verified: false });

    expect((await owner.post('/account/passkeys', answer)).status).toBe(401);
  });
});

describe('entering with a passkey', () => {
  it('opens the account without a second factor', async () => {
    await register();
    const visitor = new Browser(services);
    const login = await visitor.post(
      '/auth/passkey/login',
      await device.sign(await challengeFor(visitor)),
    );

    expect(login.body).toEqual({ stage: 'active' });
    expect((await visitor.get('/account')).body).toMatchObject({
      username: 'ana',
      recentlyVerified: true,
    });
    const [stored] = await services.database.select().from(passkeys);
    expect(stored?.lastUsedAt).toEqual(clock.now);
  });

  it('hands the alerts of the device over to the session that replaces the open one', async () => {
    await register();
    const phone = { userId: 'ana-id', id: 'phone', name: 'iPhone', endpoint: '', p256dh: '' };
    const [open] = await services.database.select().from(sessions);
    await services.database
      .insert(pushDevices)
      .values({ ...phone, auth: '', sessionId: open?.id ?? '', createdAt: clock.now });

    await owner.post('/auth/passkey/login', await device.sign(await challengeFor(owner)));
    const [replaced, ...others] = await services.database.select().from(sessions);
    expect(others).toEqual([]);
    expect(replaced?.id).not.toBe(open?.id);
    const [moved] = await services.database.select().from(pushDevices);
    expect(moved?.sessionId).toBe(replaced?.id);
  });

  it('finishes the setup when the account is incomplete', async () => {
    await register();
    await services.database.update(users).set({ secondFactor: null });
    const visitor = new Browser(services);
    const answer = await device.sign(await challengeFor(visitor));

    expect((await visitor.post('/auth/passkey/login', answer)).body).toEqual({ stage: 'setup' });
  });

  it.each([
    ['another origin', { origin: 'https://nexus.example.net' }],
    ['an unverified owner', { verified: false }],
  ])('rejects %s', async (_, overrides) => {
    await register();
    const visitor = new Browser(services);
    const answer = await device.sign(await challengeFor(visitor), overrides);

    expect(await visitor.post('/auth/passkey/login', answer)).toMatchObject({
      status: 401,
      body: { code: 'passkeyRejected' },
    });
  });

  it('accepts each challenge once and for ten minutes', async () => {
    await register();
    const visitor = new Browser(services);
    const answer = await device.sign(await challengeFor(visitor));
    expect((await visitor.post('/auth/passkey/login', answer)).status).toBe(200);
    expect((await visitor.post('/auth/passkey/login', answer)).status).toBe(401);

    const late = await device.sign(await challengeFor(visitor));
    wait(11);
    expect((await visitor.post('/auth/passkey/login', late)).status).toBe(401);
  });

  it('rejects a signature made with another key', async () => {
    await register();
    const visitor = new Browser(services);
    const forged = await (await SoftwarePasskey.create()).sign(await challengeFor(visitor));

    expect((await visitor.post('/auth/passkey/login', forged)).status).toBe(401);
    const disguised = { ...forged, id: device.id, rawId: device.id };
    expect((await visitor.post('/auth/passkey/login', disguised)).status).toBe(401);
  });

  it('rejects a copied device whose counter goes back', async () => {
    await register();
    const visitor = new Browser(services);
    const enter = async (counter: number) =>
      visitor.post(
        '/auth/passkey/login',
        await device.sign(await challengeFor(visitor), { counter }),
      );

    expect((await enter(8)).status).toBe(200);
    expect((await enter(5)).status).toBe(401);
  });

  it('stops working once removed or when the account is disabled', async () => {
    await register();
    const visitor = new Browser(services);
    await services.database.update(users).set({ status: 'disabled' }).where(eq(users.id, 'ana-id'));
    const disabled = await device.sign(await challengeFor(visitor));
    expect((await visitor.post('/auth/passkey/login', disabled)).body).toEqual({
      code: 'accountSuspended',
    });

    await services.database.update(users).set({ status: 'active' }).where(eq(users.id, 'ana-id'));
    await owner.delete(`/account/passkeys/${device.id}`);
    const removed = await device.sign(await challengeFor(visitor));
    expect((await visitor.post('/auth/passkey/login', removed)).status).toBe(401);
  });

  it('is lost when a superadmin resets the second factor', async () => {
    await register();
    const admin = await signIn(services, 'root', 'superadmin');
    const reset = await admin.post('/admin/users/ana-id/reset-second-factor');

    expect(reset.status).toBeLessThan(300);
    expect(await services.database.select().from(passkeys)).toEqual([]);
  });

  it('limits how many challenges an address can ask for and clears the old ones', async () => {
    const visitor = new Browser(services, '198.51.100.7');
    for (let count = 0; count < 60; count += 1) await visitor.post('/auth/passkey/options');
    expect((await visitor.post('/auth/passkey/options')).status).toBe(429);

    wait(20);
    const challenge = await challengeFor(visitor);
    expect(await services.database.select().from(passkeyChallenges)).toMatchObject([{ challenge }]);
  });
});

describe('confirming with a passkey', () => {
  const confirm = async (browser: Browser) => {
    const { body } = await browser.post('/account/confirmation/passkey/options');
    return browser.post('/account/confirmation/passkey', await device.sign(body.challenge));
  };

  it('clears the old challenges when it asks for a new one', async () => {
    await owner.post('/account/confirmation/passkey/options');
    wait(20);
    const { body } = await owner.post('/account/confirmation/passkey/options');

    expect(await services.database.select().from(passkeyChallenges)).toMatchObject([
      { challenge: body.challenge },
    ]);
  });

  it('renews the confirmation and offers only its own passkeys', async () => {
    await register();
    wait(13 * 60);
    expect((await owner.get('/account')).body).toMatchObject({
      passkeys: 1,
      recentlyVerified: false,
    });

    const options = await owner.post('/account/confirmation/passkey/options');
    expect(options.body.allowCredentials).toMatchObject([{ id: device.id }]);
    expect((await confirm(owner)).status).toBe(204);
    expect((await owner.get('/account')).body.recentlyVerified).toBe(true);
  });

  it('rejects the passkey of another account', async () => {
    await register();
    const other = await signIn(services, 'leo');

    expect((await confirm(other)).body).toEqual({ code: 'passkeyRejected' });
  });

  it('rejects an answer meant for entering', async () => {
    await register();
    const answer = await device.sign(await challengeFor(owner));

    expect((await owner.post('/account/confirmation/passkey', answer)).status).toBe(401);
  });
});
