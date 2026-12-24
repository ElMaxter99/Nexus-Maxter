import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { openBrowser } from '../api/scripts/setup/terminal';
const path = `/?to=/:account/api-tokens&permissionGroupKeys=${encodeURIComponent(JSON.stringify([{ key: 'd1', type: 'edit' }]))}&name=Nexus`;
const timer = setTimeout(() => { console.log('BROWSER: nothing opened'); process.exit(1); }, 90_000);
const server = createServer((request, response) => {
  response.end('ok');
  if (!request.url?.startsWith('/?')) return;
  console.log('BROWSER:', request.url === path ? 'opened with the right address' : `WRONG ${request.url}`);
  clearTimeout(timer); process.exit(request.url === path ? 0 : 1);
}).listen(0, '127.0.0.1', () => openBrowser(`http://localhost:${(server.address() as AddressInfo).port}${path}`));
