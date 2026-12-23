import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SMTPServer, type SMTPServerOptions } from 'smtp-server';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { codeMessage } from '../src/mail/messages';
import { type Encryption, sendBySmtp } from '../src/mail/smtp';
import { createSmtpConnect } from '../src/runtime/node-smtp';

const directory = mkdtempSync(join(tmpdir(), 'nexus-smtp-'));
const message = codeMessage({
  code: '482913',
  expiresAt: new Date('2026-12-23T20:41:00Z'),
  device: 'iPhone, Safari',
  place: 'Castellón',
});
let key: string;
let cert: string;
let server: SMTPServer | undefined;
let received: { from: string; to: string; content: string; secure: boolean }[];
let logins: number;

beforeAll(() => {
  const paths = [join(directory, 'key.pem'), join(directory, 'cert.pem')] as const;
  execFileSync(
    'openssl',
    [
      ...'req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 1'.split(' '),
      ...['-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'],
      ...['-keyout', paths[0], '-out', paths[1]],
    ],
    { stdio: 'ignore' },
  );
  key = readFileSync(paths[0], 'utf8');
  cert = readFileSync(paths[1], 'utf8');
});

afterAll(() => rmSync(directory, { recursive: true }));
afterEach(() => new Promise<void>((resolve) => server?.close(resolve) ?? resolve()));

async function start(options: SMTPServerOptions = {}) {
  received = [];
  logins = 0;
  server = new SMTPServer({
    key,
    cert,
    onAuth: ({ username, password }, _, done) => {
      logins++;
      const valid = username === 'nexus' && password === 'contraseña';
      done(valid ? null : new Error('Invalid login'), { user: 'nexus' });
    },
    onData: (stream, session, done) => {
      let content = '';
      stream.on('data', (chunk) => {
        content += chunk;
      });
      stream.on('end', () => {
        const { mailFrom, rcptTo } = session.envelope;
        received.push({
          from: mailFrom ? mailFrom.address : '',
          to: rcptTo[0]?.address ?? '',
          content,
          secure: session.secure,
        });
        done();
      });
    },
    ...options,
  });
  server.on('error', () => {});
  await new Promise<void>((resolve) => server?.listen(0, 'localhost', resolve));
  return (server.server.address() as AddressInfo).port;
}

function send(port: number, encryption: Encryption, password = 'contraseña', authority = cert) {
  return sendBySmtp(
    createSmtpConnect(authority),
    { host: 'localhost', port, encryption, username: 'nexus', password },
    'nexus@example.com',
    'ana@example.com',
    message,
  );
}

it.each([
  ['starttls', {}],
  ['starttls', { authMethods: ['LOGIN'] }],
  ['tls', { secure: true }],
] as const)('delivers over %s with %o', async (encryption, options) => {
  await send(await start(options as SMTPServerOptions), encryption);

  expect(received).toHaveLength(1);
  const [{ content, ...envelope } = { content: '' }] = received;
  expect(envelope).toEqual({ from: 'nexus@example.com', to: 'ana@example.com', secure: true });
  const [text = '', html = ''] = [...content.matchAll(/base64\r\n\r\n([\s\S]+?)\r\n--/g)].map(
    ([, encoded = '']) => Buffer.from(encoded, 'base64').toString(),
  );
  expect(text).toBe(message.text);
  expect(html).toBe(message.html);
});

it('never sends the password without encryption', async () => {
  const port = await start({
    hideSTARTTLS: true,
    disabledCommands: ['STARTTLS'],
    authOptional: true,
  });

  await expect(send(port, 'starttls')).rejects.toMatchObject({ details: { reason: 'encryption' } });
  expect(logins).toBe(0);
});

it('rejects an untrusted certificate, a wrong password and a closed port', async () => {
  const port = await start();

  await expect(send(port, 'starttls', 'contraseña', '')).rejects.toMatchObject({
    details: { reason: 'unreachable' },
  });
  await expect(send(port, 'starttls', 'otra')).rejects.toMatchObject({
    details: { reason: 'credentials' },
  });
  await expect(send(1, 'starttls')).rejects.toMatchObject({ details: { reason: 'unreachable' } });
  expect(received).toEqual([]);
});
