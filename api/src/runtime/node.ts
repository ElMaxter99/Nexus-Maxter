import { serve } from '@hono/node-server';
import { getConnInfo } from '@hono/node-server/conninfo';
import type { Context } from 'hono';
import { createApp } from '../app';
import { runScheduledWork } from '../scheduled-work';
import { createServices } from '../services';
import { serveWeb } from './node-assets';
import { openDatabase } from './node-database';
import { connectSmtp } from './node-smtp';

const behindProxy = process.env['BEHIND_PROXY'] === 'true';
const database = openDatabase(process.env['DATABASE_PATH'] ?? 'nexus.sqlite');
const services = await createServices(
  {
    credentialsKey: required('CREDENTIALS_KEY'),
    accessKey: required('ACCESS_KEY'),
    origin: required('APP_ORIGIN'),
  },
  {
    database,
    connectSmtp,
    clientOf: (context) => ({ address: addressOf(context), place: null }),
    runInBackground: (_, task) => void task.catch(console.error),
  },
);
const app = serveWeb(createApp(services));
const server = serve({
  fetch: app.fetch,
  port: Number(process.env['PORT'] ?? 8787),
});

let working: Promise<void> | undefined;
const timer = setInterval(() => {
  working ??= runScheduledWork(services).finally(() => {
    working = undefined;
  });
}, 60_000);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    clearInterval(timer);
    server.close(async () => {
      await working;
      database.close();
      process.exit(0);
    });
  });
}

function addressOf(context: Context): string {
  const forwarded = behindProxy && context.req.header('x-forwarded-for')?.split(',').at(-1)?.trim();
  return forwarded || getConnInfo(context).remote.address || 'unknown';
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}
