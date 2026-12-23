import { once } from 'node:events';
import { connect, type Socket } from 'node:net';
import { connect as connectTls } from 'node:tls';
import type { SmtpConnect, SmtpSocket } from '../mail/smtp';

export const connectSmtp: SmtpConnect = createSmtpConnect();

export function createSmtpConnect(authority?: string): SmtpConnect {
  const tls = (host: string, options: { port: number } | { socket: Socket }) =>
    connectTls({ ...options, host, servername: host, ca: authority });

  function adapt(socket: Socket, host: string): SmtpSocket {
    socket.on('error', () => {});
    return {
      read: async () => {
        while (!socket.destroyed && !socket.readableEnded) {
          const bytes = socket.read();
          if (bytes) return bytes;
          await Promise.race([once(socket, 'readable'), once(socket, 'close')]);
        }
        return null;
      },
      write: (bytes) =>
        new Promise((resolve, reject) => {
          socket.write(bytes, (error) => (error ? reject(error) : resolve()));
        }),
      startTls: async () => {
        socket.removeAllListeners('readable');
        const secure = tls(host, { socket });
        await once(secure, 'secureConnect');
        return adapt(secure, host);
      },
      close: async () => {
        socket.destroy();
      },
    };
  }

  return async (host, port, encryption) => {
    if (encryption === 'tls') {
      const secure = tls(host, { port });
      await once(secure, 'secureConnect');
      return adapt(secure, host);
    }
    const socket = connect({ host, port });
    await once(socket, 'connect');
    return adapt(socket, host);
  };
}
