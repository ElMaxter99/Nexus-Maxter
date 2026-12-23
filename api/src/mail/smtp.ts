import { Problem } from '../http/problem';
import { encodeBase64 } from '../security/encoding';
import type { Message } from './messages';

export type Encryption = 'starttls' | 'tls';

export type SmtpSocket = {
  read: () => Promise<Uint8Array | null>;
  write: (bytes: Uint8Array) => Promise<void>;
  startTls: () => Promise<SmtpSocket>;
  close: () => Promise<void>;
};

export type SmtpConnect = (
  host: string,
  port: number,
  encryption: Encryption,
) => Promise<SmtpSocket>;

export type SmtpServer = {
  host: string;
  port: number;
  encryption: Encryption;
  username: string;
  password: string;
};

const TIMEOUT_MS = 20_000;
const MAX_REPLY_LENGTH = 64_000;

export async function sendBySmtp(
  connect: SmtpConnect,
  server: SmtpServer,
  from: string,
  to: string,
  message: Message,
) {
  const conversation = new Conversation();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Timeout')), TIMEOUT_MS);
  });
  try {
    await Promise.race([timeout, deliver(conversation, connect, server, from, to, message)]);
  } catch (error) {
    if (error instanceof Problem) throw error;
    throw new Problem('mailRejected', { reason: 'unreachable' });
  } finally {
    clearTimeout(timer);
    await conversation.close();
  }
}

async function deliver(
  conversation: Conversation,
  connect: SmtpConnect,
  { host, port, encryption, username, password }: SmtpServer,
  from: string,
  to: string,
  message: Message,
) {
  await conversation.open(await connect(host, port, encryption));
  await conversation.expect(220, 'unreachable');
  let features = await conversation.command('EHLO nexus', 250, 'unreachable');
  if (encryption === 'starttls') {
    await conversation.command('STARTTLS', 220, 'encryption');
    await conversation.upgrade();
    features = await conversation.command('EHLO nexus', 250, 'unreachable');
  }
  if (/^AUTH[ =].*\bPLAIN\b/im.test(features)) {
    await conversation.command(
      `AUTH PLAIN ${encodeText(`\0${username}\0${password}`)}`,
      235,
      'credentials',
    );
  } else {
    await conversation.command('AUTH LOGIN', 334, 'credentials');
    await conversation.command(encodeText(username), 334, 'credentials');
    await conversation.command(encodeText(password), 235, 'credentials');
  }
  await conversation.command(`MAIL FROM:<${singleLine(from)}>`, 250, 'sender');
  await conversation.command(`RCPT TO:<${singleLine(to)}>`, 250, 'recipient');
  await conversation.command('DATA', 354, 'sender');
  await conversation.command(`${mimeMessage(from, to, message)}\r\n.`, 250, 'sender');
}

class Conversation {
  private socket: SmtpSocket | undefined;
  private buffer = '';
  private closed = false;

  async open(socket: SmtpSocket) {
    this.socket = socket;
    if (this.closed) await socket.close();
  }

  async command(line: string, code: number, failure: string) {
    await this.socket?.write(new TextEncoder().encode(`${line}\r\n`));
    return this.expect(code, failure);
  }

  async expect(code: number, failure: string): Promise<string> {
    const lines: string[] = [];
    while (true) {
      const end = this.buffer.indexOf('\r\n');
      if (end < 0) {
        await this.fill();
        continue;
      }
      const line = this.buffer.slice(0, end);
      this.buffer = this.buffer.slice(end + 2);
      lines.push(line.slice(4));
      if (line[3] === '-') continue;
      if (Number(line.slice(0, 3)) !== code) throw new Problem('mailRejected', { reason: failure });
      return lines.join('\n');
    }
  }

  async upgrade() {
    // Anything received before TLS could have been injected by a third party.
    if (this.buffer || !this.socket) throw new Error('Unexpected data before TLS');
    this.socket = await this.socket.startTls();
  }

  async close() {
    this.closed = true;
    await this.socket?.close().catch(() => {});
  }

  private async fill() {
    const bytes = await this.socket?.read();
    if (!bytes) throw new Error('Connection closed');
    this.buffer += new TextDecoder().decode(bytes);
    if (this.buffer.length > MAX_REPLY_LENGTH) throw new Error('Reply too long');
  }
}

function mimeMessage(from: string, to: string, { subject, text, html }: Message): string {
  const boundary = `nexus-${crypto.randomUUID()}`;
  const part = (type: string, content: string) => [
    `--${boundary}`,
    `Content-Type: ${type}; charset=utf-8`,
    'Content-Transfer-Encoding: base64',
    '',
    encodeText(content).replace(/(.{76})(?=.)/g, '$1\r\n'),
  ];
  return [
    `From: Nexus <${singleLine(from)}>`,
    `To: <${singleLine(to)}>`,
    `Subject: =?utf-8?B?${encodeText(subject)}?=`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${crypto.randomUUID()}@${from.split('@')[1]}>`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    ...part('text/plain', text),
    ...part('text/html', html),
    `--${boundary}--`,
  ].join('\r\n');
}

function encodeText(value: string) {
  return encodeBase64(new TextEncoder().encode(value));
}

function singleLine(address: string) {
  if (/[\s<>]/.test(address)) throw new Problem('invalidRequest');
  return address;
}
