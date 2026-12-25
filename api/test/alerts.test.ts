import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '#test-database';
import { type Alert, sendAlert } from '../src/alerts/outbox';
import { openSession } from '../src/auth/sessions';
import { alertPreferences, alerts, users } from '../src/db/schema';
import type { AlertContent } from '../src/mail/messages';
import { runScheduledWork } from '../src/scheduled-work';
import type { Services } from '../src/services';
import {
  addUser,
  Browser,
  captureResend,
  configureMail,
  createTestServices,
  type Mail,
  ORIGIN,
} from './support';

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
    log: [
      { text: 'Arrancando api-green', failed: false },
      { text: 'Health <503>', failed: true },
    ],
    path: '/operations/op-1',
  },
} satisfies Alert;

let services: Services;
let clock: { now: Date };
let outbox: Mail[];

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  ({ services, clock } = await createTestServices(await createTestDatabase()));
  await addUser(services, 'ana', { status: 'active' });
  await configureMail(services);
  outbox = [];
  vi.stubGlobal('fetch', captureResend(outbox));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function signIn() {
  const { token } = await openSession(services, 'ana-id', 'active', 'password', {
    device: 'Test',
    place: null,
  });
  const browser = new Browser(services);
  browser.useToken(token);
  return browser;
}

const wait = (minutes: number) => {
  clock.now = new Date(clock.now.getTime() + minutes * 60_000);
};

describe('failure alerts', () => {
  it('say what failed and link to the detail', async () => {
    await sendAlert(services, failure);
    expect(outbox).toHaveLength(1);
    const [mail] = outbox;
    expect(mail?.to).toBe('ana@example.com');
    expect(mail?.subject).toBe('PRO · Ha fallado Tienda · API');
    expect(mail?.text).toContain('Hora: Hoy, 20:58');
    expect(mail?.text).toContain('Activa: v1.29.3');
    expect(mail?.html).toContain(`href="${ORIGIN}/operations/op-1"`);
    expect(mail?.html).toContain('Health &lt;503&gt;');
  });

  it('are sent once per deployment', async () => {
    await sendAlert(services, failure);
    await sendAlert(services, failure);
    await runScheduledWork(services);
    expect(outbox).toHaveLength(1);
  });

  it('are retried and forget the log once sent', async () => {
    vi.stubGlobal('fetch', captureResend(outbox, { status: 500, name: 'down' }));
    await sendAlert(services, failure);
    vi.stubGlobal('fetch', captureResend(outbox));
    await runScheduledWork(services);
    expect(outbox).toEqual([]);
    wait(1);
    await runScheduledWork(services);
    expect(outbox).toHaveLength(1);
    const [alert] = await services.database.select().from(alerts);
    expect(alert).toMatchObject({ content: null, attemptAt: null, attempts: 2 });
  });

  it('are abandoned after the last retry', async () => {
    const send = vi.fn(captureResend(outbox, { status: 500, name: 'down' }));
    vi.stubGlobal('fetch', send);
    await sendAlert(services, failure);
    for (let run = 0; run < 8; run += 1) {
      wait(24 * 60);
      await runScheduledWork(services);
    }
    expect(send).toHaveBeenCalledTimes(6);
  });

  it('skip a disabled user', async () => {
    await services.database.update(users).set({ status: 'disabled' });
    await sendAlert(services, failure);
    expect(outbox).toEqual([]);
  });

  it('follow the preferences of each environment', async () => {
    const ana = await signIn();
    const preferences = (await ana.get('/alerts')).body;
    expect(preferences).toEqual({
      proFailure: true,
      preFailure: true,
      approvalPending: true,
      connections: true,
      success: false,
    });
    expect((await ana.put('/alerts', { ...preferences, preFailure: false })).status).toBe(200);
    await sendAlert(services, {
      ...failure,
      content: { ...failure.content, environment: 'pre' },
    });
    expect(outbox).toEqual([]);
    await sendAlert(services, { ...failure, key: 'failure:op-2' });
    expect(outbox).toHaveLength(1);
  });

  it.each([
    [
      { kind: 'notDeployed', reasons: ['ciFailed', 'weekend'], activeVersion: 'v1.29.3' },
      'PRO · No se ha desplegado Tienda · API',
      ['Motivo: CI con fallos, Fin de semana', 'Previsto: Hoy, 20:58', 'Activa: v1.29.3'],
    ],
    [
      { kind: 'approval', activeVersion: 'v1.29.3' },
      'PRO · Tienda · API espera tu aprobación',
      ['Ahora: v1.29.3', 'Hora: Hoy, 20:58'],
    ],
    [
      { kind: 'success', previousVersion: null },
      'PRO · Tienda · API está en PRO',
      ['Versión: v1.30.0', 'Hora: Hoy, 20:58'],
    ],
    [
      { kind: 'success', previousVersion: 'v1.29.3', library: true },
      'npm · Se ha publicado Tienda · API',
      ['Versión: v1.30.0', 'Antes: v1.29.3'],
    ],
  ] as const)('also tell about %o', async (details, subject, lines) => {
    await services.database.insert(alertPreferences).values({
      userId: 'ana-id',
      proFailure: true,
      preFailure: true,
      approvalPending: true,
      success: true,
    });
    const { component, environment, version, at, path } = failure.content;
    const content = { component, environment, version, at, path, ...details } as AlertContent;
    await sendAlert(services, { ...failure, content });
    expect(outbox[0]?.subject).toBe(subject);
    for (const line of lines) expect(outbox[0]?.text).toContain(line);
  });

  it('do not mention PRO when they are about a library', async () => {
    const content = { ...failure.content, library: true, stage: 'Publicar en npm' };
    await sendAlert(services, { ...failure, content });
    expect(outbox[0]?.subject).toBe('npm · Ha fallado Tienda · API');
    expect(`${outbox[0]?.text}${outbox[0]?.html}`).not.toContain('PRO');
    expect(outbox[0]?.html).toContain('>npm</span>');
  });

  it('can be tried from the settings, with a limit', async () => {
    const ana = await signIn();
    for (let sent = 0; sent < 5; sent += 1) {
      expect((await ana.post('/alerts/test')).status).toBe(204);
    }
    expect((await ana.post('/alerts/test')).status).toBe(429);
    expect(outbox).toHaveLength(5);
  });
});
