import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { type Alert, sendAlert } from '../src/alerts/outbox';
import { createApp } from '../src/app';
import { alerts, projects } from '../src/db/schema';
import { runScheduledWork } from '../src/scheduled-work';
import type { Services } from '../src/services';
import { answerCalls, type Call, failure, type Reply } from './network';
import {
  type Browser,
  captureResend,
  configureMail,
  createTestServices,
  type Mail,
  ORIGIN,
  signIn,
} from './support';

const TOKEN = '123456:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const OTHER_TOKEN = '654321:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB';
const at = (token: string, method: string) => `POST https://api.telegram.org/bot${token}/${method}`;
const done = { ok: true, result: true };

const deployment = {
  userId: 'ana-id',
  key: 'failure:op-1',
  projectId: 'shop',
  content: {
    kind: 'failure',
    component: 'Tienda <API>',
    environment: 'pro',
    version: 'v1.30.0',
    stage: 'Desplegar en PRO',
    at: '2026-12-23T19:58:00.000Z',
    activeVersion: 'v1.29.3',
    log: [{ text: 'clave=secreta', failed: true }],
    path: '/operations/op-1',
  },
} satisfies Alert;

let services: Services;
let clock: { now: Date };
let calls: Call[];
let mails: Mail[];
let replies: Record<string, Reply>;
let ana: Browser;
let root: Browser;

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  ({ services, clock } = await createTestServices(await createTestDatabase()));
  await configureMail(services);
  ana = await signIn(services, 'ana');
  root = await signIn(services, 'root', 'superadmin');
  await services.database
    .insert(projects)
    .values({ userId: 'ana-id', id: 'shop', name: 'Tienda', createdAt: clock.now });
  calls = [];
  mails = [];
  const resend = captureResend(mails);
  replies = {
    'POST https://api.resend.com/emails': ({ url, body }: Call) => resend(url, { body }),
  };
  for (const [token, username] of [
    [TOKEN, 'nexus_bot'],
    [OTHER_TOKEN, 'other_bot'],
  ] as const) {
    replies[at(token, 'getMe')] = { ok: true, result: { id: 1, username } };
    for (const method of ['setWebhook', 'deleteWebhook', 'sendMessage', 'setMyCommands']) {
      replies[at(token, method)] = done;
    }
  }
  answerCalls(calls, replies);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const chat = { id: 77, type: 'private', username: 'ana_tg', first_name: 'Ana' };
const callsTo = (method: string) =>
  calls.filter(({ url }) => url.endsWith(`/${method}`)).map(({ body }) => JSON.parse(body));

async function update(body: object, secret = callsTo('setWebhook').at(-1)?.secret_token) {
  const response = await createApp(services).request('/api/telegram/webhook', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-telegram-bot-api-secret-token': secret,
    },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json<{ text?: string }>() };
}

const start = (code = '') => update({ message: { chat, text: `/start ${code}`.trim() } });
const member = (status: string) =>
  update({ my_chat_member: { chat, new_chat_member: { status } } });
const codeOf = (url: string) => new URL(url).searchParams.get('start') ?? '';
const saveBot = (token = TOKEN) => root.put('/admin/integrations/telegram', { token });

async function connect() {
  const { url } = (await ana.post('/telegram/link')).body;
  return start(codeOf(url));
}

async function connected() {
  await saveBot();
  await connect();
}

describe('the bot', () => {
  it('is checked, saved and told where to write', async () => {
    expect(await root.post('/admin/integrations/telegram/test', { token: TOKEN })).toMatchObject({
      status: 200,
      body: { username: 'nexus_bot' },
    });
    expect(await saveBot()).toMatchObject({
      status: 200,
      body: { username: 'nexus_bot', accounts: 0 },
    });
    expect(callsTo('setWebhook')).toEqual([
      {
        url: `${ORIGIN}/api/telegram/webhook`,
        secret_token: expect.stringMatching(/^[\w-]{43}$/),
        allowed_updates: ['message', 'my_chat_member'],
      },
    ]);
  });

  it('is not saved with a token that Telegram rejects', async () => {
    replies[at(TOKEN, 'getMe')] = failure(401, { ok: false, description: 'Unauthorized' });
    expect(await saveBot()).toMatchObject({ status: 502, body: { reason: 'credentials' } });
    expect((await root.get('/admin/integrations/telegram')).body).toBeNull();
  });

  it('takes every account away when removed', async () => {
    await connected();
    expect((await root.get('/admin/integrations/telegram')).body.accounts).toBe(1);
    expect((await root.delete('/admin/integrations/telegram')).status).toBe(204);
    expect(callsTo('deleteWebhook')).toHaveLength(1);
    expect((await ana.get('/telegram')).body).toMatchObject({ bot: null, account: null });
  });

  it('asks everyone to connect again when it is another one', async () => {
    await connected();
    await saveBot();
    expect((await ana.get('/telegram')).body.account.lostAccess).toBe(false);
    await saveBot(OTHER_TOKEN);
    expect((await ana.get('/telegram')).body).toMatchObject({
      bot: 'other_bot',
      account: { lostAccess: true },
    });
    await runScheduledWork(services);
    expect(mails.map(({ subject }) => subject)).toEqual(['Nexus ha perdido el acceso a Telegram']);
  });
});

describe('connecting', () => {
  it('uses a link once', async () => {
    await saveBot();
    const link = (await ana.post('/telegram/link')).body;
    expect(link).toEqual({
      url: expect.stringMatching(/^https:\/\/t\.me\/nexus_bot\?start=[\w-]{43}$/),
      secondsLeft: 600,
    });
    expect((await start(codeOf(link.url))).body).toEqual({
      method: 'sendMessage',
      chat_id: '77',
      text: 'Conectado a la cuenta ana',
    });
    expect((await ana.get('/telegram')).body).toMatchObject({
      account: { name: '@ana_tg', enabled: true, lostAccess: false, lastAlertAt: null },
      projects: [{ id: 'shop', name: 'Tienda', enabled: true }],
    });
    expect((await start(codeOf(link.url))).body.text).toBe('El enlace ha caducado');
  });

  it('needs a link that has not expired', async () => {
    await saveBot();
    const { url } = (await ana.post('/telegram/link')).body;
    clock.now = new Date(clock.now.getTime() + 10 * 60_000);
    expect((await start(codeOf(url))).body.text).toBe('El enlace ha caducado');
    expect((await ana.get('/telegram')).body.account).toBeNull();
  });

  it('only listens to Telegram, in private chats', async () => {
    await saveBot();
    const { url } = (await ana.post('/telegram/link')).body;
    const message = { chat: { ...chat, type: 'group' }, text: `/start ${codeOf(url)}` };
    expect((await update({ message }, 'wrong')).status).toBe(403);
    expect(await update({ message })).toEqual({ status: 200, body: {} });
    expect((await ana.get('/telegram')).body.account).toBeNull();
  });

  it('is not possible without a bot', async () => {
    expect((await ana.post('/telegram/link')).body.code).toBe('integrationNotConfigured');
  });

  it('can be undone', async () => {
    await connected();
    expect((await ana.delete('/telegram')).status).toBe(204);
    expect((await ana.get('/telegram')).body.account).toBeNull();
    await sendAlert(services, deployment);
    expect(callsTo('sendMessage')).toEqual([]);
    expect(mails).toHaveLength(1);
  });
});

describe('alerts', () => {
  beforeEach(connected);

  it('carry a button and leave the log out', async () => {
    await sendAlert(services, deployment);
    expect(callsTo('sendMessage')).toEqual([
      {
        chat_id: '77',
        parse_mode: 'HTML',
        text: [
          '<b>PRO · Ha fallado Tienda &lt;API&gt;</b>',
          'Versión: v1.30.0',
          'Etapa: Desplegar en PRO',
          'Activa: v1.29.3',
        ].join('\n'),
        reply_markup: {
          inline_keyboard: [[{ text: 'Ver el fallo', url: `${ORIGIN}/operations/op-1` }]],
        },
      },
    ]);
    expect(mails).toHaveLength(1);
    expect((await ana.get('/telegram')).body.account.lastAlertAt).toBe(clock.now.toISOString());
  });

  it('are retried without repeating the mail', async () => {
    replies[at(TOKEN, 'sendMessage')] = failure(500);
    await sendAlert(services, deployment);
    replies[at(TOKEN, 'sendMessage')] = done;
    clock.now = new Date(clock.now.getTime() + 60_000);
    await runScheduledWork(services);
    expect(callsTo('sendMessage')).toHaveLength(2);
    expect(mails).toHaveLength(1);
    expect(await services.database.select().from(alerts)).toMatchObject([
      { channel: 'mail', attemptAt: null },
      { channel: 'telegram', attemptAt: null, attempts: 2 },
    ]);
  });

  it('follow their own choice of kinds', async () => {
    const { account } = (await ana.get('/telegram')).body;
    expect(account.alerts).toMatchObject({ proFailure: true, preFailure: false });
    await ana.put('/telegram/alerts', { ...account.alerts, proFailure: false });
    await sendAlert(services, deployment);
    expect(callsTo('sendMessage')).toEqual([]);
    expect(mails).toHaveLength(1);
  });

  it('can be paused for the account', async () => {
    await ana.put('/telegram', { enabled: false });
    await sendAlert(services, deployment);
    expect(callsTo('sendMessage')).toEqual([]);
  });

  it('can be turned off for a project, from two places', async () => {
    expect((await ana.put('/telegram/projects/shop', { enabled: false })).status).toBe(204);
    await sendAlert(services, deployment);
    expect(callsTo('sendMessage')).toEqual([]);
    expect((await ana.get('/projects/shop')).body.telegramAlerts).toBe(false);
    await ana.put('/projects/shop', { name: 'Tienda' });
    expect((await ana.get('/projects/shop')).body.telegramAlerts).toBe(false);
    await ana.put('/projects/shop', { name: 'Tienda', telegramAlerts: true });
    await sendAlert(services, { ...deployment, key: 'failure:op-2' });
    expect(callsTo('sendMessage')).toHaveLength(1);
    expect((await ana.put('/telegram/projects/none', { enabled: true })).status).toBe(404);
  });

  it('end with a mail when the bot is blocked', async () => {
    replies[at(TOKEN, 'sendMessage')] = failure(403, { ok: false });
    await sendAlert(services, deployment);
    expect(mails.map(({ subject }) => subject)).toEqual([
      'PRO · Ha fallado Tienda <API>',
      'Nexus ha perdido el acceso a Telegram',
    ]);
    expect(mails[1]?.text).toContain(`${ORIGIN}/connections/telegram/connect`);
    expect((await ana.get('/telegram')).body.account.lostAccess).toBe(true);
    await sendAlert(services, { ...deployment, key: 'failure:op-2' });
    expect(callsTo('sendMessage')).toHaveLength(1);
  });

  it('come back when the bot is unblocked', async () => {
    await member('kicked');
    await member('kicked');
    expect(mails).toHaveLength(1);
    expect((await ana.get('/telegram')).body.account.lostAccess).toBe(true);
    await member('member');
    expect((await start()).body.text).toBe('Conectado a la cuenta ana');
    await sendAlert(services, deployment);
    expect(callsTo('sendMessage')).toHaveLength(1);
  });

  it('are tried in every connected channel', async () => {
    expect((await ana.post('/alerts/test')).status).toBe(204);
    expect(callsTo('sendMessage')).toMatchObject([{ text: '<b>Aviso de prueba</b>' }]);
    expect(mails).toHaveLength(1);
  });
});
