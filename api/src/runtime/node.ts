import { serve } from '@hono/node-server';
import { createApp } from '../app';
import { openDatabase } from './node-database';

const database = openDatabase(process.env['DATABASE_PATH'] ?? 'nexus.sqlite');
const server = serve({
  fetch: createApp(database).fetch,
  port: Number(process.env['PORT'] ?? 8787),
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close(() => {
      database.close();
      process.exit(0);
    });
  });
}
