import { drizzle } from 'drizzle-orm/d1';
import { createApp } from '../app';
import * as schema from '../db/schema';

export default {
  fetch(request, env, context) {
    return createApp(drizzle(env.DB, { schema })).fetch(request, env, context);
  },
} satisfies ExportedHandler<Env>;
