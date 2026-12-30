import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { sendAlert } from '../src/alerts/outbox';
import { createApp } from '../src/app';
import { telegramPeople } from '../src/db/schema';
import { runScheduledWork } from '../src/scheduled-work';
import type { Services } from '../src/services';
import { answerCalls, type Call, failure, type Reply } from './network';
import { type Browser, configureMail, createTestServices, signIn } from './support';

const TOKEN = '123456:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const at = (method: string) => `POST https://api.telegram.org/bot${TOKEN}/${method}`;
const done = { ok: true, result: true };
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64');

let services: Services;
let clock: { now: Date };
let calls: Call[];
let replies: Record<string, Reply>;
let ana: Browser;
let root: Browser;

const marc = {
  id: 77,
  type: 'private',
  username: 'marcsoler',
  first_name: 'Marc',
  last_name: 'S.',
};
const withPhoto = { ok: true, result: { photos: [[{ file_id: 'small', width: 160 }]] } };
const callsTo = (method: string) => calls.filter(({ url }) => url.endsWith(`/${method}`));
const bodies = (method: string) => callsTo(method).map(({ body }) => JSON.parse(body));
const wait = (time: number) => {
  clock.now = new Date(clock.now.getTime() + time);
};

async function say(text: string, chat: object = marc, update_id?: number) {
  const response = await createApp(services).request('/api/telegram/webhook', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-telegram-bot-api-secret-token': bodies('setWebhook').at(-1).secret_token,
    },
    body: JSON.stringify({ update_id, message: { chat, text } }),
  });
  expect(response.status).toBe(200);
  return (await response.json<{ text?: string }>()).text;
}

async function flood(messages = 11) {
  const answers = [];
  for (let index = 0; index < messages; index++) answers.push(await say('hola'));
  return answers;
}

async function connect() {
  const { url } = (await ana.post('/telegram/link')).body;
  return say(`/start ${new URL(url).searchParams.get('start')}`);
}

const person = async (id = 77) => (await root.get(`/admin/telegram/people/${id}`)).body;
const people = async (query = '') => (await root.get(`/admin/telegram/people${query}`)).body;

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  ({ services, clock } = await createTestServices(await createTestDatabase()));
  clock.now = new Date('2026-12-23T12:00:00Z');
  await configureMail(services);
  ana = await signIn(services, 'ana');
  root = await signIn(services, 'root', 'superadmin');
  calls = [];
  replies = {
    [at('getMe')]: {
      ok: true,
      result: { id: 1, username: 'nexus_bot', first_name: 'Nexus', can_join_groups: true },
    },
    [at('getMyShortDescription')]: { ok: true, result: { short_description: 'Avisos' } },
    [at('getMyDescription')]: { ok: true, result: { description: 'Avisos de Nexus' } },
    [at('getUserProfilePhotos')]: { ok: true, result: { photos: [] } },
  };
  for (const method of [
    'setWebhook',
    'deleteWebhook',
    'sendMessage',
    'setMyCommands',
    'setMyName',
    'setMyDescription',
    'setMyShortDescription',
    'setMySettings',
    'setMyProfilePhoto',
    'removeMyProfilePhoto',
  ]) {
    replies[at(method)] = done;
  }
  answerCalls(calls, replies);
  expect((await root.put('/admin/integrations/telegram', { token: TOKEN })).status).toBe(200);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('counts once what Telegram sends again', async () => {
  await flood(10);
  expect(await say('hola', marc, 5)).toBe('Vas muy rápido. Aviso 1 de 2.');
  expect(await say('hola', marc, 5)).toBeUndefined();
  expect(await person()).toMatchObject({ messagesToday: 11, warnings: 1 });
  await say('hola', marc, 6);
  expect(await person()).toMatchObject({ messagesToday: 12 });
});

it('warns by hand even when the bot does not warn by itself', async () => {
  await say('hola');
  await root.put('/admin/telegram/messages/warning', { text: '', enabled: false });
  expect((await root.post('/admin/telegram/people/77/warn')).status).toBe(200);
  expect(bodies('sendMessage').at(-1).text).toBe('Vas muy rápido. Aviso 1 de 2.');
  expect(await person()).toMatchObject({ warnings: 1 });
});

describe('the summary', () => {
  it('counts who writes', async () => {
    await say('hola');
    await say('hola');
    await connect();
    expect((await root.get('/admin/telegram')).body).toEqual({
      username: 'nexus_bot',
      name: 'Nexus',
      photo: false,
      accounts: 1,
      people: 1,
      messagesToday: 3,
      muted: 0,
      blocked: 0,
      texts: 7,
      replies: 1,
      phrases: 0,
      messagesPerMinute: 10,
    });
    wait(DAY);
    expect((await root.get('/admin/telegram')).body.messagesToday).toBe(0);
  });

  it('is there when Telegram does not answer', async () => {
    replies[at('getMe')] = failure(500);
    expect((await root.get('/admin/telegram')).body).toMatchObject({ name: null, people: 0 });
  });

  it('is only for the superadmin', async () => {
    expect((await ana.get('/admin/telegram')).status).toBe(403);
    expect((await ana.get('/admin/telegram/people')).status).toBe(403);
  });

  it('is empty without a bot', async () => {
    await root.delete('/admin/integrations/telegram');
    expect(await root.get('/admin/telegram')).toMatchObject({ status: 200, body: null });
  });
});

describe('the profile', () => {
  const profile = {
    name: 'Nexus',
    shortDescription: 'Avisos',
    description: 'Avisos de Nexus',
    joinsGroups: true,
  };

  it('sends only what changes', async () => {
    expect((await root.get('/admin/telegram/profile')).body).toEqual({
      username: 'nexus_bot',
      ...profile,
      photo: false,
      suggestsPhoto: true,
    });
    const saved = await root.put('/admin/telegram/profile', {
      ...profile,
      name: 'Nexus de Ana',
      joinsGroups: false,
    });
    expect(saved.status).toBe(204);
    expect(bodies('setMyName')).toEqual([{ name: 'Nexus de Ana' }]);
    expect(bodies('setMySettings')).toEqual([{ can_join_groups: false }]);
    for (const method of ['setMyDescription', 'setMyShortDescription', 'setMyProfilePhoto']) {
      expect(callsTo(method)).toEqual([]);
    }
  });

  it('changes and removes the photo', async () => {
    const put = (photo: unknown) => root.put('/admin/telegram/profile', { ...profile, photo });
    expect((await put(jpeg)).status).toBe(204);
    expect(callsTo('setMyProfilePhoto')).toHaveLength(1);
    replies[at('getUserProfilePhotos')] = withPhoto;
    expect((await put(null)).status).toBe(204);
    expect(callsTo('removeMyProfilePhoto')).toHaveLength(1);
    expect((await put(Buffer.from('<svg>').toString('base64'))).status).toBe(400);
  });

  it('stops suggesting a photo once it has been removed', async () => {
    expect((await root.put('/admin/telegram/profile', { ...profile, photo: null })).status).toBe(
      204,
    );
    expect(callsTo('removeMyProfilePhoto')).toEqual([]);
    expect((await root.get('/admin/telegram/profile')).body).toMatchObject({
      photo: false,
      suggestsPhoto: false,
    });
  });

  it('says when Telegram does not take the photo', async () => {
    replies[at('setMyProfilePhoto')] = failure(400, { ok: false, description: 'Bad Request' });
    const photo = { ...profile, photo: jpeg };
    expect(await root.put('/admin/telegram/profile', photo)).toMatchObject({
      status: 502,
      body: { reason: 'photo' },
    });
    expect((await root.get('/admin/telegram/profile')).body.suggestsPhoto).toBe(true);
  });

  it('accepts a photo larger than other requests', async () => {
    const photo = Buffer.concat([Buffer.from(jpeg, 'base64'), Buffer.alloc(200_000)]);
    const request = { ...profile, photo: photo.toString('base64') };
    expect((await root.put('/admin/telegram/profile', request)).status).toBe(204);
    expect((await root.put('/admin/telegram/limits', request)).status).toBe(400);
  });

  it('says until when Telegram limits the changes', async () => {
    replies[at('setMyName')] = failure(429, { ok: false, parameters: { retry_after: 3600 } });
    expect(await root.put('/admin/telegram/profile', { ...profile, name: 'Otro' })).toMatchObject({
      status: 502,
      body: { reason: 'quota', retryAfterSeconds: 3600 },
    });
  });

  it('serves the photo that Telegram keeps', async () => {
    replies[at('getUserProfilePhotos')] = { ok: true, result: { photos: [] } };
    expect((await root.get('/admin/telegram/photo')).status).toBe(404);
    replies[at('getUserProfilePhotos')] = {
      ok: true,
      result: {
        photos: [
          [
            { file_id: 'small', width: 160 },
            { file_id: 'medium', width: 320 },
          ],
        ],
      },
    };
    replies[at('getFile')] = { ok: true, result: { file_path: 'photos/1.jpg' } };
    replies[`GET https://api.telegram.org/file/bot${TOKEN}/photos/1.jpg`] = new Response('"photo"');
    expect(await root.get('/admin/telegram/photo')).toMatchObject({ status: 200, body: 'photo' });
    expect(bodies('getFile')).toEqual([{ file_id: 'medium' }]);
  });
});

describe('the messages', () => {
  it('answer everyone until they are changed', async () => {
    expect(await say('/start')).toBe('Hola, Marc. Conecta tu cuenta desde los ajustes de Nexus.');
    expect(await say('/start nada')).toBe('El enlace ha caducado');
    expect(await say('/ayuda')).toBe('Los avisos se eligen en Ajustes, dentro de Nexus.');
    expect(await say('hola')).toBe('Solo envío avisos. Prueba con /ayuda.');
    expect(await connect()).toBe('Conectado a la cuenta ana');
  });

  it('can be changed and silenced', async () => {
    const put = (name: string, body: object) => root.put(`/admin/telegram/messages/${name}`, body);
    const text = 'Soy {bot}, {usuario}';
    expect((await put('welcome', { text, enabled: true })).status).toBe(204);
    expect(await say('/start')).toBe('Soy @nexus_bot, @marcsoler');
    expect((await put('other', { text: 'No', enabled: false })).status).toBe(204);
    expect(await say('hola')).toBeUndefined();
    expect((await put('welcome', { text: '{nombr}', enabled: true })).status).toBe(400);
    expect((await put('welcome', { text: ' ', enabled: true })).status).toBe(400);
    expect((await put('none', { text, enabled: true })).status).toBe(404);
    const { texts } = (await root.get('/admin/telegram/messages')).body;
    expect(texts[0]).toMatchObject({ name: 'welcome', text, enabled: true });
  });

  it('include replies that Telegram shows in its menu', async () => {
    const reply = { command: 'estado', description: 'Dónde verlo', text: 'En Inicio, {nombre}.' };
    expect((await root.post('/admin/telegram/replies', reply)).status).toBe(204);
    expect(bodies('setMyCommands').at(-1)).toEqual({
      commands: [
        { command: 'ayuda', description: 'Cómo elegir los avisos' },
        { command: 'estado', description: 'Dónde verlo' },
      ],
    });
    expect(await say('/estado@nexus_bot')).toBe('En Inicio, Marc.');
    expect((await root.post('/admin/telegram/replies', reply)).body.code).toBe('nameTaken');
    const taken = await root.put('/admin/telegram/replies/estado', { ...reply, command: 'ayuda' });
    expect(taken.body.code).toBe('nameTaken');
    const renamed = { ...reply, command: 'donde' };
    expect((await root.put('/admin/telegram/replies/estado', renamed)).status).toBe(204);
    expect(await say('/donde')).toBe('En Inicio, Marc.');
    expect((await root.delete('/admin/telegram/replies/donde')).status).toBe(204);
    expect((await root.delete('/admin/telegram/replies/donde')).status).toBe(404);
    const start = { ...reply, command: 'start' };
    expect((await root.post('/admin/telegram/replies', start)).status).toBe(400);
  });

  it('keep a reply out when Telegram does not take it', async () => {
    replies[at('setMyCommands')] = failure(500);
    const reply = { command: 'estado', description: 'Dónde', text: 'En Inicio.' };
    expect((await root.post('/admin/telegram/replies', reply)).status).toBe(502);
    expect((await root.get('/admin/telegram/messages')).body.replies).toHaveLength(1);
  });
});

describe('the phrases', () => {
  const deployment = (kind: 'failure' | 'approval', key: string) => ({
    userId: 'ana-id',
    key,
    content: {
      kind,
      component: 'Tienda <API>',
      environment: 'pro' as const,
      version: 'v1.30.0',
      activeVersion: null,
      stage: 'Desplegar en PRO',
      log: [],
      at: '2026-12-23T12:00:00Z',
      path: '/deployments/1' as const,
    },
  });
  const put = (kind: string, phrases: string[]) =>
    root.put(`/admin/telegram/phrases/${kind}`, { phrases });
  const lastLine = () => bodies('sendMessage').at(-1).text.split('\n').at(-1);

  beforeEach(async () => {
    await connect();
  });

  it('are only suggested until they are saved', async () => {
    const [, failed] = (await root.get('/admin/telegram/messages')).body.phrases;
    expect(failed).toMatchObject({ kind: 'failure', phrases: null });
    expect(failed.suggested).toHaveLength(2);
    await sendAlert(services, deployment('failure', 'one'));
    expect(lastLine()).toBe('Etapa: Desplegar en PRO');
    expect((await put('failure', failed.suggested)).status).toBe(204);
    expect((await root.get('/admin/telegram')).body.phrases).toBe(2);
  });

  it('close the alerts of their kind', async () => {
    const phrases = ['Primera', ' {nombre}: {componente} {version} en {entorno} '];
    expect((await put('failure', phrases)).status).toBe(204);
    vi.spyOn(Math, 'random').mockReturnValue(0.99);
    await sendAlert(services, deployment('failure', 'one'));
    expect(lastLine()).toBe('<i>Marc: Tienda &lt;API&gt; v1.30.0 en PRO</i>');
    await sendAlert(services, deployment('approval', 'two'));
    expect(lastLine()).toBe('Versión: v1.30.0');
    await put('failure', []);
    await sendAlert(services, deployment('failure', 'three'));
    expect(lastLine()).toBe('Etapa: Desplegar en PRO');
  });

  it('are checked', async () => {
    expect((await put('failure', ['{versio}'])).status).toBe(400);
    expect((await put('failure', [' '])).status).toBe(400);
    expect((await put('failure', ['a'.repeat(121)])).status).toBe(400);
    expect((await put('failure', Array(11).fill('Hola'))).status).toBe(400);
    expect((await put('other', [])).status).toBe(404);
    expect((await ana.put('/admin/telegram/phrases/failure', { phrases: [] })).status).toBe(403);
  });
});

describe('the limits', () => {
  it('warn, mute for longer each time and block', async () => {
    expect((await flood(13)).slice(10)).toEqual([
      'Vas muy rápido. Aviso 1 de 2.',
      undefined,
      undefined,
    ]);
    wait(MINUTE);
    expect((await flood()).at(-1)).toBe('Vas muy rápido. Aviso 2 de 2.');
    wait(MINUTE);
    expect((await flood()).at(-1)).toBe('No te responderé hasta las 14:02.');
    expect(await person()).toMatchObject({ status: 'muted', warnings: 2 });
    wait(MINUTE);
    expect(await say('hola')).toBeUndefined();
    wait(60 * MINUTE);
    expect((await person()).status).toBe('open');
    expect((await flood()).at(-1)).toBe('No te responderé hasta las 14:03 del 24 dic.');
    wait(DAY);
    expect((await flood()).at(-1)).toMatch('No te responderé');
    wait(DAY);
    expect((await flood()).at(-1)).toBeUndefined();
    expect(await person()).toMatchObject({
      status: 'blocked',
      moderation: [
        { summary: 'Bloqueo', moderator: null },
        { summary: 'Silencio de 24 horas' },
        { summary: 'Silencio de 24 horas' },
        { summary: 'Silencio de 1 hora' },
        { summary: 'Aviso 2 de 2' },
        { summary: 'Aviso 1 de 2' },
      ],
    });
  });

  it('forget old warnings', async () => {
    await flood();
    wait(30 * DAY);
    root = await signIn(services, 'eva', 'superadmin');
    expect((await person()).warnings).toBe(0);
    expect((await flood()).at(-1)).toBe('Vas muy rápido. Aviso 1 de 2.');
  });

  it('can be changed and turned off', async () => {
    const limits = (await root.get('/admin/telegram/limits')).body;
    const put = (changes: object) => root.put('/admin/telegram/limits', { ...limits, ...changes });
    expect((await put({ messagesPerMinute: 0 })).status).toBe(400);
    expect((await put({ messagesPerMinute: 2 })).status).toBe(204);
    expect((await flood(3)).at(-1)).toMatch('Aviso 1');
    wait(MINUTE);
    expect((await put({ automatic: false })).status).toBe(204);
    expect((await flood(15)).at(-1)).toBe('Solo envío avisos. Prueba con /ayuda.');
  });

  it('can leave out whoever has no account', async () => {
    const limits = (await root.get('/admin/telegram/limits')).body;
    await root.put('/admin/telegram/limits', { ...limits, onlyConnected: true });
    expect(await say('/start')).toBeUndefined();
    expect(await say('/start nada')).toBeUndefined();
    expect(await connect()).toBe('Conectado a la cuenta ana');
    expect(await say('/ayuda')).toMatch('Ajustes');
  });
});

describe('the people', () => {
  it('can be searched and filtered', async () => {
    await say('hola');
    await say('hola', { id: 78, type: 'private', first_name: 'Lucía' });
    await connect();
    await root.post('/admin/telegram/people/78/mute', { minutes: null });
    expect(await people()).toMatchObject({ total: 2 });
    expect(await people('?limit=1')).toMatchObject({ total: 2, people: [{ id: '78' }] });
    const cases = {
      '?search=@marc': ['77'],
      '?search=luc': ['78'],
      '?search=%25': [],
      '?status=connected': ['77'],
      '?status=muted': ['78'],
      '?status=blocked': [],
    };
    for (const [query, ids] of Object.entries(cases)) {
      const { people: found, total } = await people(query);
      expect([query, found.map(({ id }: { id: string }) => id), total]).toEqual([
        query,
        ids,
        ids.length,
      ]);
    }
    expect((await root.get('/admin/telegram/people?status=other')).status).toBe(400);
  });

  it('are warned, muted and forgiven by hand', async () => {
    await say('hola');
    const act = (action: string, body?: object) =>
      root.post(`/admin/telegram/people/77/${action}`, body);
    expect((await act('warn')).body).toMatchObject({
      name: 'Marc S.',
      warnings: 1,
      maxWarnings: 2,
      moderation: [{ summary: 'Aviso 1 de 2', moderator: 'root' }],
    });
    expect((await act('mute', { minutes: 1440 })).body).toMatchObject({
      status: 'muted',
      mutedUntil: '2026-12-24T12:00:00.000Z',
    });
    expect(bodies('sendMessage').map(({ text }) => text)).toEqual([
      'Vas muy rápido. Aviso 1 de 2.',
      'No te responderé hasta las 13:00 del 24 dic.',
    ]);
    expect(await say('hola')).toBeUndefined();
    expect((await act('forgive')).body).toMatchObject({ status: 'open', warnings: 0 });
    expect((await act('forgive')).status).toBe(409);
    expect(await say('/ayuda')).toMatch('Ajustes');
    expect((await act('mute', { minutes: 5 })).status).toBe(400);
    expect((await root.post('/admin/telegram/people/99/warn')).status).toBe(404);
  });

  it('are not warned when the message does not arrive', async () => {
    await say('hola');
    replies[at('sendMessage')] = failure(403, { ok: false });
    expect((await root.post('/admin/telegram/people/77/warn')).status).toBe(502);
    expect(await person()).toMatchObject({ warnings: 0, moderation: [] });
    expect((await root.post('/admin/telegram/people/77/mute', { minutes: 60 })).status).toBe(200);
  });

  it('lose their connection when blocked, until they are let in again', async () => {
    await connect();
    expect((await person()).accounts).toEqual(['ana']);
    expect((await root.post('/admin/telegram/people/77/block')).body).toMatchObject({
      status: 'blocked',
      accounts: [],
    });
    expect((await ana.get('/telegram')).body.account).toBeNull();
    expect(await connect()).toBeUndefined();
    expect((await ana.get('/telegram')).body.account).toBeNull();
    expect((await root.post('/admin/telegram/people/77/warn')).status).toBe(409);
    await root.post('/admin/telegram/people/77/forgive');
    expect(await connect()).toBe('Conectado a la cuenta ana');
  });

  it('are forgotten after 90 days without writing', async () => {
    await connect();
    await say('hola', { id: 78, type: 'private', first_name: 'Lucía' });
    await say('hola', { id: 79, type: 'private', first_name: 'Dani' });
    await root.post('/admin/telegram/people/78/warn');
    await root.post('/admin/telegram/people/79/block');
    wait(91 * DAY);
    await runScheduledWork(services);
    const left = await services.database.select().from(telegramPeople);
    expect(left.map(({ chatId }) => chatId).sort()).toEqual(['77', '79']);
  });
});
