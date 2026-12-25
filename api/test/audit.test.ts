import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { type Alert, sendAlert } from '../src/alerts/outbox';
import { markActivityFailed, recordActivity } from '../src/audit/activity';
import { mailInvitation } from '../src/auth/codes';
import { savePassword } from '../src/auth/passwords';
import { activity, sentMails, users } from '../src/db/schema';
import { runScheduledWork } from '../src/scheduled-work';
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
  signIn,
} from './support';

const alert = {
  userId: 'ana-id',
  key: 'failure:op-1',
  content: {
    kind: 'failure',
    component: 'Tienda · API',
    environment: 'pro',
    version: 'v1.30.0',
    stage: 'Desplegar en PRO',
    at: '2026-12-23T19:58:00.000Z',
    activeVersion: null,
    log: [{ text: 'Health 503', failed: true }],
    path: '/operations/op-1',
  },
} satisfies Alert;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

let services: Services;
let clock: { now: Date };
let outbox: Mail[];
let admin: Browser;
let settled: () => Promise<unknown>;

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  ({ services, clock, settled } = await createTestServices(await createTestDatabase()));
  await configureMail(services);
  outbox = [];
  vi.stubGlobal('fetch', captureResend(outbox));
  admin = await signIn(services, 'admin', 'superadmin');
  await addUser(services, 'ana', { status: 'active' });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const wait = (milliseconds: number) => {
  clock.now = new Date(clock.now.getTime() + milliseconds);
};
const rejectWith = (name: string, status = 429) =>
  vi.stubGlobal('fetch', captureResend(outbox, { status, name }));
const listMails = async (query = '') => (await admin.get(`/admin/audit/mails${query}`)).body;
const listActivity = async (query = '') => (await admin.get(`/admin/audit/activity${query}`)).body;
const summaries = async (query = '') =>
  (await listActivity(query)).entries.map(({ summary }: { summary: string }) => summary);

async function abandon() {
  rejectWith('daily_quota_exceeded');
  await sendAlert(services, alert);
  for (const minutes of [1, 5, 15, 60, 240]) {
    wait(minutes * MINUTE);
    await runScheduledWork(services);
  }
  return (await listMails()).entries[0];
}

describe('sent mails', () => {
  it('are listed with who receives them', async () => {
    await sendAlert(services, alert);
    expect(await listMails()).toEqual({
      entries: [
        {
          id: expect.any(String),
          user: { id: 'ana-id', username: 'ana' },
          recipient: 'ana@example.com',
          kind: 'alert',
          subject: 'PRO · Ha fallado Tienda · API',
          status: 'sent',
          reason: null,
          createdAt: clock.now.toISOString(),
        },
      ],
      totals: { sent: 1, queued: 0, failed: 0 },
    });
  });

  it('keep the content of the alerts', async () => {
    await sendAlert(services, alert);
    const [{ id }] = (await listMails()).entries;
    expect((await admin.get(`/admin/audit/mails/${id}`)).body).toMatchObject({
      sender: 'nexus@example.com',
      provider: 'resend',
      attempts: [{ at: clock.now.toISOString(), reason: null }],
      canRetry: false,
      preview: {
        title: 'Ha fallado Tienda · API',
        label: 'pro',
        log: [{ text: 'Health 503', failed: true }],
        button: 'Ver el fallo',
        hidesCode: false,
      },
    });
  });

  it('never keep a code', async () => {
    const [ana] = await services.database.select().from(users).where(eq(users.id, 'ana-id'));
    if (!ana) throw new Error('No user');
    await mailInvitation(services, ana);
    const code = outbox[0]?.code ?? '';
    expect(code).toMatch(/^\d{6}$/);
    const [{ id, kind }] = (await listMails()).entries;
    expect(kind).toBe('invitation');
    const { body } = await admin.get(`/admin/audit/mails/${id}`);
    expect(body.preview).toMatchObject({ title: 'Ya tienes acceso a Nexus', hidesCode: true });
    expect(JSON.stringify(await services.database.select().from(sentMails))).not.toContain(code);
    expect((await admin.post(`/admin/audit/mails/${id}/retry`)).status).toBe(403);
  });

  it('add up the attempts of an alert until it is given up', async () => {
    rejectWith('daily_quota_exceeded');
    await sendAlert(services, alert);
    expect(await listMails()).toMatchObject({
      entries: [{ status: 'queued', reason: 'quota' }],
      totals: { queued: 1 },
    });
    const mail = await abandon();
    expect(mail).toMatchObject({ status: 'failed', reason: 'quota' });
    const { body } = await admin.get(`/admin/audit/mails/${mail.id}`);
    expect(body.attempts).toHaveLength(6);
    expect(body.canRetry).toBe(true);
  });

  it('can be sent again when an alert failed', async () => {
    const { id } = await abandon();
    rejectWith('invalid_api_key', 401);
    expect((await admin.post(`/admin/audit/mails/${id}/retry`)).body).toMatchObject({
      status: 'failed',
      reason: 'credentials',
    });
    vi.stubGlobal('fetch', captureResend(outbox));
    const { status, body } = await admin.post(`/admin/audit/mails/${id}/retry`);
    expect(status).toBe(200);
    expect(body).toMatchObject({ status: 'sent', reason: null, canRetry: false });
    expect(body.attempts).toHaveLength(8);
    expect(outbox).toHaveLength(1);
    expect((await admin.post(`/admin/audit/mails/${id}/retry`)).status).toBe(409);
    expect(outbox).toHaveLength(1);
  });

  it('are sent again only once when it is asked twice at the same time', async () => {
    const { id } = await abandon();
    vi.stubGlobal('fetch', captureResend(outbox));
    const answers = await Promise.all([
      admin.post(`/admin/audit/mails/${id}/retry`),
      admin.post(`/admin/audit/mails/${id}/retry`),
    ]);
    expect(answers.filter(({ status }) => status === 200)).toHaveLength(1);
    expect(outbox).toHaveLength(1);
  });

  it('stop waiting when the account is suspended', async () => {
    rejectWith('daily_quota_exceeded');
    await sendAlert(services, alert);
    await services.database.update(users).set({ status: 'disabled' }).where(eq(users.id, 'ana-id'));
    wait(MINUTE);
    await runScheduledWork(services);
    const [mail] = (await listMails()).entries;
    expect(mail.status).toBe('failed');
    expect((await admin.post(`/admin/audit/mails/${mail.id}/retry`)).status).toBe(403);
  });

  it('are kept when the invited user could not be created', async () => {
    rejectWith('validation_error', 422);
    const invitation = { username: 'leo', email: 'leo@example.com', role: 'user' };
    expect((await admin.post('/admin/users', invitation)).status).toBe(502);
    expect((await listMails()).entries).toMatchObject([
      { user: null, recipient: 'leo@example.com', kind: 'invitation', status: 'failed' },
    ]);
  });

  it('are filtered and read in pages', async () => {
    for (const number of [1, 2, 3]) {
      await sendAlert(services, { ...alert, key: `failure:${number}` });
    }
    wait(MINUTE);
    await admin.post('/admin/mail/test', { provider: 'resend', sender: 'nexus@example.com' });
    expect(await listMails('?kind=test')).toMatchObject({ entries: [{ kind: 'test' }] });
    expect((await listMails('?userId=ana-id')).totals.sent).toBe(3);
    expect((await listMails('?status=failed')).entries).toEqual([]);
    expect((await listMails(`?since=${clock.now.toISOString()}`)).totals.sent).toBe(1);

    const first = await listMails('?limit=2');
    const second = await listMails(`?limit=2&before=${first.entries[1].id}`);
    expect(first.totals.sent).toBe(4);
    const ids = [...first.entries, ...second.entries].map(({ id }) => id);
    expect(new Set(ids).size).toBe(4);
    expect((await admin.get('/admin/audit/mails?kind=nada')).status).toBe(400);
  });

  it('last 90 days, and the activity a year', async () => {
    clock.now = new Date('2026-12-23T20:00:00Z');
    await sendAlert(services, alert);
    await recordActivity(
      services,
      { userId: 'ana-id', device: null, place: null },
      { action: 'signIn', summary: 'Ha entrado' },
    );
    const count = async () => [
      (await services.database.select().from(sentMails)).length,
      (await services.database.select().from(activity)).length,
    ];
    wait(89 * DAY);
    await runScheduledWork(services);
    expect(await count()).toEqual([1, 1]);
    wait(2 * DAY);
    await runScheduledWork(services);
    expect(await count()).toEqual([0, 1]);
    wait(300 * DAY);
    await runScheduledWork(services);
    expect(await count()).toEqual([0, 0]);
  });
});

describe('activity', () => {
  it('tells who came in, who tried and from where', async () => {
    await services.database.update(users).set({ secondFactor: 'email' });
    await savePassword(services, 'ana-id', PASSWORD, { resetByEmail: false });
    const browser = new Browser(services);
    const login = (proof: string) =>
      browser.post('/auth/password/login', { identifier: 'ana', proof });
    expect((await login(OTHER_PROOF)).status).toBe(401);
    wait(MINUTE);
    expect((await login(PROOF)).body).toEqual({ stage: 'secondFactor' });
    await browser.post('/auth/second-factor/email');
    await settled();
    const answer = { method: 'email', code: outbox.at(-1)?.code };
    expect((await browser.post('/auth/second-factor', answer)).body).toEqual({ stage: 'active' });
    wait(MINUTE);
    await browser.delete('/auth/session');

    const { entries, total } = await listActivity('?userId=ana-id&area=access');
    expect(total).toBe(3);
    expect(entries).toMatchObject([
      { summary: 'Ha salido', status: 'succeeded' },
      { summary: 'Ha entrado', status: 'succeeded' },
      { summary: 'Contraseña incorrecta', status: 'failed' },
    ]);
    const { body } = await admin.get(`/admin/audit/activity/${entries[1].id}`);
    expect(body).toMatchObject({
      user: { id: 'ana-id', username: 'ana' },
      area: 'access',
      device: 'iPhone, Safari',
      place: 'Málaga',
      change: null,
    });
  });

  it('does not say anything about names that nobody has', async () => {
    const browser = new Browser(services);
    await browser.post('/auth/password/login', { identifier: 'nadie', proof: PROOF });
    expect((await listActivity()).total).toBe(0);
  });

  it('keeps what the superadmin does, without secrets', async () => {
    await admin.put('/admin/mail', {
      provider: 'resend',
      sender: 'avisos@example.com',
      token: 're_secret',
    });
    wait(MINUTE);
    await admin.put('/admin/users/ana-id/password', {
      password: PASSWORD,
      mustChange: true,
      closeSessions: true,
    });
    wait(MINUTE);
    await admin.post('/admin/users/ana-id/disable');
    const { entries } = await listActivity();
    expect(entries).toMatchObject([
      { summary: 'Usuario ana suspendido', area: 'users', user: { username: 'admin' } },
      { summary: 'Contraseña temporal generada para ana', area: 'users' },
      { summary: 'Remitente del correo cambiado', area: 'configuration' },
    ]);
    const { body } = await admin.get(`/admin/audit/activity/${entries[2].id}`);
    expect(body.change).toEqual({ before: 'nexus@example.com', after: 'avisos@example.com' });
    const stored = JSON.stringify(await services.database.select().from(activity));
    for (const secret of ['re_secret', PASSWORD.salt, PASSWORD.proof]) {
      expect(stored).not.toContain(secret);
    }
  });

  it('keeps what users do in their projects', async () => {
    const eva = await signIn(services, 'eva');
    const { body } = await eva.post('/projects', { name: 'Tienda' });
    wait(MINUTE);
    await eva.put(`/projects/${body.id}`, { name: 'Tienda nueva' });
    wait(MINUTE);
    await eva.delete(`/projects/${body.id}`);
    expect(await summaries('?area=projects')).toEqual([
      'Proyecto Tienda nueva eliminado',
      'Nombre de un proyecto cambiado',
      'Proyecto Tienda creado',
    ]);
  });

  it('marks as failed the deployment that ends badly', async () => {
    const actor = { userId: 'ana-id', device: null, place: null };
    for (const operationId of ['op-1', 'op-2']) {
      const summary = `Desplegar ${operationId}`;
      await recordActivity(services, actor, { action: 'deployment', summary, operationId });
    }
    await markActivityFailed(services, 'op-1');
    const { entries } = await listActivity('?area=deployments');
    const failed = entries.filter(({ status }: { status: string }) => status === 'failed');
    expect(failed).toMatchObject([{ summary: 'Desplegar op-1' }]);
  });

  it('is only for superadmins', async () => {
    const eva = await signIn(services, 'eva');
    for (const path of ['/admin/audit/mails', '/admin/audit/activity']) {
      expect((await eva.get(path)).status).toBe(403);
    }
  });
});
