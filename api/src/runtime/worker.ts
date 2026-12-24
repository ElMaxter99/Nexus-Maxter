import { drizzle } from 'drizzle-orm/d1';
import { createApp } from '../app';
import * as schema from '../db/schema';
import { runScheduledWork } from '../scheduled-work';
import { createServices } from '../services';
import { connectSmtp } from './worker-smtp';

export default {
  async fetch(request, env, execution) {
    return createApp(await servicesFor(env, execution)).fetch(request, env, execution);
  },
  async scheduled(_, env, execution) {
    await runScheduledWork(await servicesFor(env, execution));
  },
} satisfies ExportedHandler<Env>;

function servicesFor(env: Env, execution: ExecutionContext) {
  return createServices(
    { credentialsKey: env.CREDENTIALS_KEY, accessKey: env.ACCESS_KEY, origin: env.APP_ORIGIN },
    {
      database: drizzle(env.DB, { schema }),
      connectSmtp,
      clientOf: ({ req }) => ({
        address: req.header('cf-connecting-ip') ?? 'unknown',
        place: (req.raw.cf?.['city'] as string | undefined) ?? null,
      }),
      runInBackground: (_, task) => execution.waitUntil(task.catch(console.error)),
    },
  );
}
