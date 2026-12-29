import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { type Alert, sendAlert } from '../src/alerts/outbox';
import { openSession } from '../src/auth/sessions';
import { pushDevices, pushKeys, sessions } from '../src/db/schema';
import { runScheduledWork } from '../src/scheduled-work';
import { decodeBase64Url, encodeBase64Url } from '../src/security/encoding';
import type { Services } from '../src/services';
import { type Browser, createTestServices, ORIGIN, signIn } from './support';

const failure = {
  userId: 'ana-id',
  key: 'failure:op-1',
  content: {
    kind: 'failure',
    component: 'Tienda · API',
    environment: 'pro',
    version: 'v1.30.0',
    stage: 'Desplegar en PRO',
    at: '2026-12-23T19:58:00.000Z',
    activeVersion: 'v1.29.3',
    log: [{ text: 'Clave secreta', failed: true }],
    path: '/operations/op-1',
  },
} satisfies Alert;

type Push = { url: string; headers: Headers; body: Uint8Array<ArrayBuffer> };
type Phone = Awaited<ReturnType<typeof createPhone>>;

const encoder = new TextEncoder();
const CURVE = { name: 'ECDH', namedCurve: 'P-256' };

let services: Services;
let clock: { now: Date };
let ana: Browser;
let pushes: Push[];
let statuses: Record<string, number>;

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  ({ services, clock } = await createTestServices(await createTestDatabase()));
  ana = await signIn(services, 'ana');
  await ana.put('/alerts', {
    proFailure: false,
    preFailure: false,
    approvalPending: false,
    connections: false,
    success: false,
  });
  pushes = [];
  statuses = {};
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    pushes.push({
      url,
      headers: new Headers(init.headers),
      body: init.body as Uint8Array<ArrayBuffer>,
    });
    return new Response(null, { status: statuses[url] ?? 201 });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function createPhone(name: string) {
  const keys = (await crypto.subtle.generateKey(CURVE, true, ['deriveBits'])) as CryptoKeyPair;
  const publicKey = new Uint8Array(
    (await crypto.subtle.exportKey('raw', keys.publicKey)) as ArrayBuffer,
  );
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const endpoint = `https://web.push.apple.com/${name}`;
  return {
    keys,
    publicKey,
    auth,
    endpoint,
    subscription: {
      endpoint,
      p256dh: encodeBase64Url(publicKey),
      auth: encodeBase64Url(auth),
    },
  };
}

async function hkdf(
  secret: ArrayBuffer,
  salt: Uint8Array<ArrayBuffer>,
  info: BufferSource,
  size: number,
) {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, size * 8);
}

async function read({ keys, publicKey, auth }: Phone, { body }: Push) {
  const salt = body.slice(0, 16);
  const sender = body.slice(21, 86);
  const algorithm = {
    name: 'ECDH',
    public: await crypto.subtle.importKey('raw', sender, CURVE, false, []),
  } as unknown as SubtleCryptoDeriveKeyAlgorithm;
  const shared = await crypto.subtle.deriveBits(algorithm, keys.privateKey, 256);
  const info = new Uint8Array([...encoder.encode('WebPush: info\0'), ...publicKey, ...sender]);
  const secret = await hkdf(shared, auth, info, 32);
  const [contentKey, nonce] = await Promise.all([
    hkdf(secret, salt, encoder.encode('Content-Encoding: aes128gcm\0'), 16),
    hkdf(secret, salt, encoder.encode('Content-Encoding: nonce\0'), 12),
  ]);
  const key = await crypto.subtle.importKey('raw', contentKey, 'AES-GCM', false, ['decrypt']);
  const text = new Uint8Array(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, body.slice(86)),
  );
  expect(text.at(-1)).toBe(2);
  return JSON.parse(new TextDecoder().decode(text.slice(0, -1)));
}

async function subscribe(browser: Browser, name: string) {
  const phone = await createPhone(name);
  expect((await browser.post('/push/devices', phone.subscription)).status).toBe(204);
  return phone;
}

const devicesOf = async (browser: Browser) => (await browser.get('/push')).body.devices;

const sentTo = () => pushes.map(({ url }) => url.split('/').at(-1));

describe('alerts in the app', () => {
  it('say what happened and open their page', async () => {
    const phone = await subscribe(ana, 'phone');
    await sendAlert(services, failure);
    expect(pushes).toHaveLength(1);
    const [push] = pushes as [Push];
    const message = await read(phone, push);
    expect(message).toMatchObject({
      web_push: 8030,
      notification: {
        title: 'Ha fallado Tienda · API',
        body: 'PRO · v1.30.0 · Desplegar en PRO',
        navigate: `${ORIGIN}/operations/op-1`,
        data: { onActionClick: { default: { url: `${ORIGIN}/operations/op-1` } } },
      },
    });
    expect(JSON.stringify(message)).not.toContain('Clave secreta');
  });

  it('are signed with the key that the browsers subscribe with', async () => {
    await subscribe(ana, 'phone');
    const { key } = (await ana.get('/push')).body;
    await sendAlert(services, failure);
    const [, token = '', used] =
      /^vapid t=([^,]+), k=(.+)$/.exec(pushes[0]?.headers.get('authorization') ?? '') ?? [];
    expect(used).toBe(key);
    const [head, claims = '', signature = ''] = token.split('.');
    expect(JSON.parse(new TextDecoder().decode(decodeBase64Url(claims)))).toEqual({
      aud: 'https://web.push.apple.com',
      exp: clock.now.getTime() / 1000 + 12 * 60 * 60,
      sub: ORIGIN,
    });
    const curve = { name: 'ECDSA', namedCurve: 'P-256' };
    const publicKey = await crypto.subtle.importKey('raw', decodeBase64Url(key), curve, false, [
      'verify',
    ]);
    const valid = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      publicKey,
      decodeBase64Url(signature),
      encoder.encode(`${head}.${claims}`),
    );
    expect(valid).toBe(true);
  });

  it('follow their own preferences', async () => {
    await subscribe(ana, 'phone');
    const { alerts } = (await ana.get('/push')).body;
    expect(Object.values(alerts)).toEqual([true, true, true, true, true]);
    expect((await ana.put('/push/alerts', { ...alerts, proFailure: false })).status).toBe(204);
    await sendAlert(services, failure);
    expect(pushes).toEqual([]);
  });

  it('reach every device and forget the ones that are gone', async () => {
    const [phone, laptop] = [await subscribe(ana, 'phone'), await subscribe(ana, 'laptop')];
    statuses[phone.endpoint] = 410;
    await sendAlert(services, failure);
    expect(sentTo().sort()).toEqual(['laptop', 'phone']);
    const left = await services.database.select().from(pushDevices);
    expect(left.map(({ endpoint }) => endpoint)).toEqual([laptop.endpoint]);
  });

  it('are not repeated in a device that already got them', async () => {
    const phone = await subscribe(ana, 'phone');
    await subscribe(ana, 'laptop');
    statuses[phone.endpoint] = 500;
    await sendAlert(services, failure);
    clock.now = new Date(clock.now.getTime() + 60_000);
    await runScheduledWork(services);
    expect(pushes).toHaveLength(2);
  });

  it('are retried when no device gets them', async () => {
    const phone = await subscribe(ana, 'phone');
    statuses[phone.endpoint] = 500;
    await sendAlert(services, failure);
    statuses = {};
    clock.now = new Date(clock.now.getTime() + 60_000);
    await runScheduledWork(services);
    expect(sentTo()).toEqual(['phone', 'phone']);
  });
});

describe('devices', () => {
  it('are named, repeated only once and removed', async () => {
    const phone = await subscribe(ana, 'phone');
    await ana.post('/push/devices', phone.subscription);
    const [device, ...rest] = await devicesOf(ana);
    expect(rest).toEqual([]);
    const hash = await crypto.subtle.digest('SHA-256', encoder.encode(phone.endpoint));
    expect(device).toMatchObject({
      id: encodeBase64Url(new Uint8Array(hash)),
      name: 'iPhone, Safari',
    });
    expect((await ana.delete(`/push/devices/${device.id}`)).status).toBe(204);
    expect(await devicesOf(ana)).toEqual([]);
    expect((await ana.delete(`/push/devices/${device.id}`)).status).toBe(404);
  });

  it('keep the last ten', async () => {
    for (let index = 0; index < 11; index += 1) {
      clock.now = new Date(clock.now.getTime() + 1000);
      await subscribe(ana, `phone-${index}`);
    }
    const kept = await services.database.select().from(pushDevices);
    expect(kept).toHaveLength(10);
    expect(kept.some(({ endpoint }) => endpoint.endsWith('/phone-0'))).toBe(false);
  });

  it('only point to the services of the browsers', async () => {
    const { subscription } = await createPhone('phone');
    for (const endpoint of [
      'https://example.com/push',
      'http://web.push.apple.com/push',
      'https://web.push.apple.com.example.com/push',
      'https://web.push.apple.com:8443/push',
    ]) {
      expect((await ana.post('/push/devices', { ...subscription, endpoint })).status).toBe(400);
    }
    expect((await ana.post('/push/devices', { ...subscription, auth: 'abc' })).status).toBe(400);
  });

  it('belong to their user', async () => {
    const eva = await signIn(services, 'eva');
    await subscribe(ana, 'phone');
    const [device] = await devicesOf(ana);
    expect((await eva.delete(`/push/devices/${device.id}`)).status).toBe(404);
    expect(await devicesOf(eva)).toEqual([]);
    const [session] = (await ana.get('/account/sessions')).body;
    await eva.post('/account/sessions/close', {
      sessionId: session.id,
      proof: btoa('p'.repeat(32)),
    });
    expect(await devicesOf(ana)).toHaveLength(1);
  });

  it('stop getting alerts when they sign out', async () => {
    await subscribe(ana, 'phone');
    await ana.delete('/auth/session');
    await sendAlert(services, failure);
    expect(pushes).toEqual([]);
  });

  it('follow the session that opens them later', async () => {
    await subscribe(ana, 'phone');
    const [device] = await devicesOf(ana);
    await services.database.update(pushDevices).set({ sessionId: 'an-old-one' });
    expect((await ana.post(`/push/devices/${device.id}/refresh`)).status).toBe(204);
    await ana.delete('/auth/session');
    expect(await services.database.select().from(pushDevices)).toEqual([]);
  });

  it('wait while their session is over', async () => {
    await subscribe(ana, 'phone');
    const [device] = await devicesOf(ana);
    await services.database.update(sessions).set({ expiresAt: clock.now });
    await sendAlert(services, failure);
    await runScheduledWork(services);
    expect(pushes).toEqual([]);
    expect(await services.database.select().from(pushDevices)).toHaveLength(1);

    const here = { device: 'iPhone, Safari', place: null };
    const { token } = await openSession(services, 'ana-id', 'active', 'passkey', here);
    ana.useToken(token);
    await ana.post(`/push/devices/${device.id}/refresh`);
    await sendAlert(services, { ...failure, key: 'failure:op-2' });
    expect(sentTo()).toEqual(['phone']);
  });

  it('subscribe again when the key no longer opens', async () => {
    await subscribe(ana, 'phone');
    const { key } = (await ana.get('/push')).body;
    await services.database.update(pushKeys).set({ encryptedKey: 'v1.AAAA.AAAA' });
    const { body } = await ana.get('/push');
    expect(body.key).not.toBe(key);
    expect(body.devices).toEqual([]);
  });
});
