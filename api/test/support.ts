import { createApp } from '../src/app';
import { openSession } from '../src/auth/sessions';
import type { Database } from '../src/db/database';
import { users } from '../src/db/schema';
import { saveMailSettings } from '../src/mail/settings';
import type { SmtpConnect } from '../src/mail/smtp';
import { createServices, type Services } from '../src/services';

export const ORIGIN = 'https://nexus.example.com';
export const PROOF = btoa('p'.repeat(32));
export const OTHER_PROOF = btoa('x'.repeat(32));
export const PASSWORD = { salt: btoa('s'.repeat(16)), proof: PROOF };

export type Mail = { to: string; subject: string; text: string; html: string; code: string };

export async function createTestServices(database: Database) {
  const clock = { now: new Date('2026-12-23T20:00:00Z') };
  const background: Promise<unknown>[] = [];
  const services: Services = {
    ...(await createServices(
      { credentialsKey: btoa('c'.repeat(32)), accessKey: btoa('a'.repeat(32)), origin: ORIGIN },
      {
        database,
        connectSmtp: (() => Promise.reject(new Error('No network'))) as SmtpConnect,
        clientOf: ({ req }) => ({
          address: req.header('x-test-address') ?? '192.0.2.1',
          place: 'Málaga',
        }),
        runInBackground: (_, task) => background.push(task.catch(() => {})),
      },
    )),
    now: () => clock.now,
  };
  return { services, clock, settled: () => Promise.all(background.splice(0)) };
}

export function captureResend(outbox: Mail[], fail?: { status: number; name: string }) {
  return async (_: unknown, init?: RequestInit) => {
    if (fail) return Response.json({ name: fail.name }, { status: fail.status });
    const { to, subject, text, html } = JSON.parse(String(init?.body));
    outbox.push({ to: to[0], subject, text, html, code: /\b\d{6}\b/.exec(text)?.[0] ?? '' });
    return Response.json({ id: 'demo' });
  };
}

export async function configureMail(services: Services) {
  await saveMailSettings(services, {
    provider: 'resend',
    sender: 'nexus@example.com',
    token: 're_demo',
  });
}

export async function addUser(
  { database, now }: Services,
  username: string,
  values: Partial<typeof users.$inferInsert> = {},
) {
  await database.insert(users).values({
    id: `${username}-id`,
    username,
    email: `${username}@example.com`,
    role: 'user',
    status: 'invited',
    createdAt: now(),
    ...values,
  });
  return `${username}-id`;
}

export class Browser {
  private cookies = new Map<string, string>();

  constructor(
    private readonly services: Services,
    private readonly address = '192.0.2.1',
  ) {}

  async send(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const response = await createApp(this.services).request(`/api${path}`, {
      method,
      headers: {
        origin: ORIGIN,
        'content-type': 'application/json',
        'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0) Version/19.0 Safari/604.1',
        'x-test-address': this.address,
        cookie: [...this.cookies].map((pair) => pair.join('=')).join('; '),
        ...headers,
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const cookie = response.headers.get('set-cookie');
    for (const change of response.headers.getSetCookie()) {
      const [, name = '', value = ''] = /^([^=]+)=([^;]*)/.exec(change) ?? [];
      if (value) this.cookies.set(name, value);
      else this.cookies.delete(name);
    }
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null, setCookie: cookie };
  }

  get = (path: string) => this.send('GET', path);
  post = (path: string, body?: unknown) => this.send('POST', path, body);
  put = (path: string, body?: unknown) => this.send('PUT', path, body);
  delete = (path: string) => this.send('DELETE', path);

  useToken(token: string) {
    this.cookies.set('__Host-nexus', token);
  }

  copy() {
    const other = new Browser(this.services, this.address);
    other.cookies = new Map(this.cookies);
    return other;
  }
}

export async function signIn(
  services: Services,
  username: string,
  role: 'user' | 'superadmin' = 'user',
) {
  const id = await addUser(services, username, { role, status: 'active', secondFactor: 'app' });
  const { token } = await openSession(services, id, 'active', 'password', {
    device: 'Mac, Chrome',
    place: null,
  });
  const browser = new Browser(services);
  browser.useToken(token);
  return browser;
}
