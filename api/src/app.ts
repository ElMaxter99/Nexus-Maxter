import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { Database } from './db/database';

export function createApp(database: Database) {
  const app = new Hono();

  app.get('/health', async (context) => {
    try {
      await database.run(sql`select 1`);
      return context.json({ status: 'ok' });
    } catch (error) {
      console.error('Database unavailable', error);
      return context.json({ status: 'unavailable' }, 503);
    }
  });

  return app;
}
