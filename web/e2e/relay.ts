import { once } from 'node:events';
import type { AddressInfo, Socket } from 'node:net';
import { connect, createServer } from 'node:net';

/** Reaches Nexus from an address that can be cut. WebKit cannot open a page with `setOffline`. */
export async function openRelay(target: string) {
  const { protocol, port } = new URL(target);
  const sockets = new Set<Socket>();
  const server = createServer((client) => {
    const nexus = connect(Number(port), 'localhost');
    for (const [from, to] of [
      [client, nexus],
      [nexus, client],
    ] as const) {
      sockets.add(from);
      from.on('error', () => to.destroy());
      from.on('close', () => {
        sockets.delete(from);
        to.destroy();
      });
      from.pipe(to);
    }
  });
  let listeningOn = 0;
  const restore = async () => {
    server.listen(listeningOn, 'localhost');
    await once(server, 'listening');
    listeningOn = (server.address() as AddressInfo).port;
  };
  const cut = async () => {
    if (!server.listening) return;
    server.close();
    for (const socket of sockets) socket.destroy();
    await once(server, 'close');
  };
  await restore();
  return { origin: `${protocol}//localhost:${listeningOn}`, cut, restore };
}
