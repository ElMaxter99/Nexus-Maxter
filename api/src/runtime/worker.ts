import { drizzle } from 'drizzle-orm/d1';
import { createApp } from '../app';
import * as schema from '../db/schema';
import { createServices } from '../services';
import { connectSmtp } from './worker-smtp';

export default {
  async fetch(request, env, execution) {
    const services = await createServices(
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
    return createApp(services).fetch(request, env, execution);
  },
} satisfies ExportedHandler<Env>;
