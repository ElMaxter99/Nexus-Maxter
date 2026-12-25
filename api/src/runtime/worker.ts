import { drizzle } from 'drizzle-orm/d1';
import { createApp } from '../app';
import * as schema from '../db/schema';
import { runScheduledWork } from '../scheduled-work';
import { createServices } from '../services';
import { connectSmtp } from './worker-smtp';

type Nexus = Awaited<ReturnType<typeof createNexus>>;

let nexus: Nexus | undefined;

export default {
  async fetch(request, env, execution) {
    const { app } = await nexusFor(env);
    return app.fetch(request, env, execution);
  },
  async scheduled(_, env) {
    const { services } = await nexusFor(env);
    await runScheduledWork(services);
  },
} satisfies ExportedHandler<Env>;

/** Building the app takes a good part of the 10 ms of CPU of a request, so it is kept. */
async function nexusFor(env: Env) {
  nexus ??= await createNexus(env);
  return nexus;
}

async function createNexus(env: Env) {
  const services = await createServices(
    {
      credentialsKey: env.CREDENTIALS_KEY,
      accessKey: env.ACCESS_KEY,
      origin: env.APP_ORIGIN,
      repository: env.NEXUS_REPOSITORY,
    },
    {
      database: drizzle(env.DB, { schema }),
      connectSmtp,
      clientOf: ({ req }) => ({
        address: req.header('cf-connecting-ip') ?? 'unknown',
        place: (req.raw.cf?.['city'] as string | undefined) ?? null,
      }),
      runInBackground: ({ executionCtx }, task) =>
        executionCtx.waitUntil(task.catch(console.error)),
    },
  );
  return { services, app: createApp(services) };
}
