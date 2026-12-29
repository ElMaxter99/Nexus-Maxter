import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { tellAdmins, tellSignIn } from '../src/alerts/admins';
import { alerts, integrations, mailSettings, users } from '../src/db/schema';
import { storeIntegration } from '../src/integrations/settings';
import type { AlertContent } from '../src/mail/messages';
import { sendMail } from '../src/mail/settings';
import { pushText } from '../src/push/message';
import { runScheduledWork } from '../src/scheduled-work';
import { encodeBase64Url } from '../src/security/encoding';
import type { Services } from '../src/services';
import { createLink, redeemLink } from '../src/telegram/accounts';
import { telegramMessage } from '../src/telegram/message';
import { answerCalls, type Call, failure, type Reply } from './network';
import {
  addUser,
  Browser,
  captureResend,
  configureMail,
  createTestServices,
  type Mail,
  ORIGIN,
  OTHER_PROOF,
  signIn,
} from './support';

const BOT = 'https://api.telegram.org/bot123456:demo';
const RESEND = 'POST https://api.resend.com/emails';
const allOn = {
  failure: true,
  approval: true,
  installed: true,
  access: true,
  signIn: true,
  blocked: true,
};
const failed: AlertContent = {
  kind: 'failure',
  component: 'Nexus',
  environment: 'pro',
  version: 'v1.9.8',
  stage: 'Publicar',
  activeVersion: 'v1.9.7',
  log: [],
  at: '2026-12-23T19:58:00.000Z',
  path: '/nexus',
};

let services: Services;
let clock: { now: Date };
let settled: () => Promise<unknown>;
let root: Browser;
let calls: Call[];
let mails: Mail[];
let replies: Record<string, Reply>;

const wait = async (minutes: number) => {
  clock.now = new Date(clock.now.getTime() + minutes * 60_000);
  await runScheduledWork(services);
};
const subjects = () => mails.map(({ subject }) => subject);
const connectBot = () =>
  storeIntegration(services, 'telegram', {
    token: '123456:demo',
    username: 'nexus_bot',
    webhookSecret: 'secret',
  });

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  ({ services, clock, settled } = await createTestServices(await createTestDatabase()));
  await configureMail(services);
  root = await signIn(services, 'root', 'superadmin');
  calls = [];
  mails = [];
  const resend = captureResend(mails);
  replies = {
    [RESEND]: ({ url, body }: Call) => resend(url, { body }),
    [`POST ${BOT}/getMe`]: { ok: true, result: { id: 1, username: 'nexus_bot' } },
    [`POST ${BOT}/sendMessage`]: { ok: true, result: true },
  };
  answerCalls(calls, replies);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the alerts of a superadmin', () => {
  it('are their own, and all start on', async () => {
    expect((await root.get('/alerts')).body).toEqual(allOn);
    expect((await root.get('/push')).body.alerts).toEqual(allOn);
    const ana = await signIn(services, 'ana');
    expect((await ana.get('/alerts')).body).not.toHaveProperty('blocked');
    expect((await ana.put('/alerts', allOn)).status).toBe(400);
  });

  it('are chosen for each channel', async () => {
    const quiet = { ...allOn, failure: false };
    expect((await root.put('/alerts', quiet)).status).toBe(200);
    expect((await root.get('/alerts')).body).toEqual(quiet);
    expect((await root.get('/push')).body.alerts).toEqual(allOn);
    await tellAdmins(services, { key: 'one', content: failed });
    expect(subjects()).toEqual([]);
    await root.put('/alerts', allOn);
    await tellAdmins(services, { key: 'two', content: failed });
    expect(subjects()).toEqual(['PRO · Ha fallado Nexus']);
  });

  it('do not go to anybody else', async () => {
    await signIn(services, 'ana');
    await tellAdmins(services, { key: 'one', content: failed });
    expect(mails.map(({ to }) => to)).toEqual(['root@example.com']);
  });

  it('open the page of the superadmin whatever account is open', () => {
    const content = {
      kind: 'signIn',
      username: 'root',
      device: 'Windows, Edge',
      place: 'Madrid',
      at: '2026-12-23T19:58:00.000Z',
      path: '/superadmin/settings/account',
    } as const;
    expect(pushText(content, 'tag', services)).toEqual({
      title: 'Entrada nueva en Root',
      body: 'Windows, Edge · Madrid',
      path: '/superadmin/settings/account',
      tag: 'tag',
    });
    expect(telegramMessage(content, services)).toEqual({
      html: '<b>Entrada nueva en Root</b>\nDispositivo: Windows, Edge\nLugar: Madrid',
      button: { text: 'Ver sesiones', url: `${ORIGIN}/superadmin/settings/account` },
    });
  });
});

describe('entrances', () => {
  const enter = async (username: string) => {
    const browser = new Browser(services);
    await browser.post('/auth/code/request', { identifier: username });
    await settled();
    const code = mails.at(-1)?.code;
    return browser.post('/auth/code/login', { identifier: username, code });
  };

  it('are told once somebody is in, and only of a superadmin', async () => {
    const device = { device: 'Windows, Edge', place: 'Madrid' };
    await signIn(services, 'ana');
    await tellSignIn(services, 'ana-id', device);
    await tellSignIn(services, 'root-id', device);
    await wait(1);
    expect(subjects()).toEqual(['Entrada nueva en Root']);
    expect(mails[0]?.text).toContain('Dispositivo: Windows, Edge\nLugar: Madrid');
  });

  it('are not told while the second factor is missing', async () => {
    await enter('root');
    mails.length = 0;
    await wait(1);
    expect(subjects()).toEqual([]);
  });

  it('are told once when they are blocked', async () => {
    await addUser(services, 'lucia', { status: 'active' });
    const fail = async (address: string, times: number) => {
      const browser = new Browser(services, address);
      for (let index = 0; index < times; index += 1) {
        await browser.post('/auth/password/login', { identifier: 'lucia', proof: OTHER_PROOF });
      }
    };
    await fail('192.0.2.1', 4);
    await wait(1);
    expect(subjects()).toEqual([]);
    await fail('192.0.2.1', 3);
    await fail('198.51.100.1', 5);
    await wait(1);
    expect(subjects()).toEqual(['Entrada bloqueada para Lucia']);
    expect(mails[0]?.text).toContain('Intentos: 5 fallidos');
    expect(mails[0]?.text).toContain('Hasta: Hoy, 21:15');
    expect(mails[0]?.text).toContain(`${ORIGIN}/users/lucia-id`);
  });
});

describe('integrations', () => {
  it('are checked every hour and told once until they work again', async () => {
    await connectBot();
    await wait(1);
    expect(subjects()).toEqual([]);
    const works = replies[`POST ${BOT}/getMe`];
    replies[`POST ${BOT}/getMe`] = failure(401, { ok: false });
    await wait(30);
    expect(subjects()).toEqual([]);
    await wait(31);
    await wait(1);
    await wait(61);
    expect(subjects()).toEqual(['Nexus ha perdido el acceso a Telegram']);
    replies[`POST ${BOT}/getMe`] = works;
    await wait(61);
    const [stored] = await services.database.select().from(integrations);
    expect(stored?.lostAccessAt).toBeNull();
  });

  it('are not lost because the provider does not answer', async () => {
    await connectBot();
    replies[`POST ${BOT}/getMe`] = failure(500, { ok: false });
    await wait(1);
    await wait(1);
    expect(subjects()).toEqual([]);
  });

  it('tell about the mail by the other channels', async () => {
    await connectBot();
    const { code } = await createLink(services, 'root-id');
    const chat = { id: '77', name: '@root', fullName: 'Root', username: 'root' };
    await redeemLink(services, code, chat);
    expect((await root.get('/telegram')).body.account.alerts).toEqual(allOn);

    const works = replies[RESEND];
    replies[RESEND] = failure(401, { name: 'invalid_api_key' });
    await tellAdmins(services, { key: 'one', content: failed });
    calls.length = 0;
    await wait(1);
    const said = calls
      .filter(({ url }) => url.endsWith('/sendMessage'))
      .map(({ body }) => JSON.parse(body).text);
    expect(said).toEqual([expect.stringContaining('Nexus no puede enviar correos')]);
    const queued = await services.database.select().from(alerts).where(eq(alerts.channel, 'mail'));
    expect(queued.filter(({ key }) => key.startsWith('integration'))).toEqual([]);

    replies[RESEND] = works;
    await sendMail(
      services,
      { userId: 'root-id', to: 'root@example.com', kind: 'test' },
      async () => ({
        subject: 'Hola',
        text: 'Hola',
        html: 'Hola',
        preview: { title: 'Hola', hidesCode: false },
      }),
    );
    const [settings] = await services.database.select().from(mailSettings);
    expect(settings?.lostAccessAt).toBeNull();
  });
});

it('reaches the devices of a superadmin', async () => {
  const keys = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ])) as CryptoKeyPair;
  const raw = new Uint8Array((await crypto.subtle.exportKey('raw', keys.publicKey)) as ArrayBuffer);
  const endpoint = 'https://web.push.apple.com/phone';
  const auth = encodeBase64Url(crypto.getRandomValues(new Uint8Array(16)));
  replies[`POST ${endpoint}`] = () => new Response(null, { status: 201 });
  await services.database.update(users).set({ email: null });
  expect((await root.post('/alerts/test')).status).toBe(403);
  const added = await root.post('/push/devices', { endpoint, p256dh: encodeBase64Url(raw), auth });
  expect(added.status).toBe(204);
  await tellAdmins(services, { key: 'one', content: failed });
  expect(calls.filter(({ url }) => url === endpoint)).toHaveLength(1);

  expect((await root.post('/alerts/test')).status).toBe(204);
  expect(calls.filter(({ url }) => url === endpoint)).toHaveLength(2);
});
