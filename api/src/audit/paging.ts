import { count, type SQL } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import { z } from 'zod';
import type { Database } from '../db/database';

export const PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 200;

export const periodAndPage = z.object({
  userId: z.string().min(1).max(100).optional(),
  since: z.iso
    .datetime()
    .transform((value) => new Date(value))
    .optional(),
  before: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).optional(),
});

export async function countRows(database: Database, table: SQLiteTable, matching?: SQL) {
  const [row] = await database.select({ total: count() }).from(table).where(matching);
  return row?.total ?? 0;
}
