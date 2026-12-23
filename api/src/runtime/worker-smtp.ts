import { connect } from 'cloudflare:sockets';
import type { SmtpConnect, SmtpSocket } from '../mail/smtp';

export const connectSmtp: SmtpConnect = async (hostname, port, encryption) => {
  const secureTransport = encryption === 'tls' ? 'on' : 'starttls';
  return adapt(connect({ hostname, port }, { secureTransport, allowHalfOpen: false }));
};

function adapt(socket: Socket): SmtpSocket {
  const reader: ReadableStreamDefaultReader<Uint8Array> = socket.readable.getReader();
  const writer = socket.writable.getWriter();
  return {
    read: async () => (await reader.read()).value ?? null,
    write: (bytes) => writer.write(bytes),
    startTls: async () => {
      reader.releaseLock();
      writer.releaseLock();
      return adapt(socket.startTls());
    },
    close: () => socket.close(),
  };
}
