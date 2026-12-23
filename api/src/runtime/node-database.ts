import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import BetterSqlite from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from '../db/schema';

const migrationsDirectory = join(import.meta.dirname, '../../migrations');

export function openDatabase(path: string) {
  const client = new BetterSqlite(path);
  client.pragma('journal_mode = WAL');
  client.pragma('foreign_keys = ON');
  applyMigrations(client);
  return Object.assign(drizzle(client, { schema }), { close: () => client.close() });
}

export function restoreDatabase(path: string, dump: string) {
  const client = new BetterSqlite(path);
  try {
    // D1 exports tables alphabetically, before the ones they refer to.
    client.pragma('foreign_keys = OFF');
    client.exec(dump);
    if ((client.pragma('foreign_key_check') as unknown[]).length > 0) {
      throw new Error('The dump has broken references');
    }
  } finally {
    client.close();
  }
}

// Same bookkeeping table as wrangler, so a database exported from D1 keeps its history.
function applyMigrations(client: BetterSqlite.Database) {
  client.exec(`create table if not exists d1_migrations (
    id integer primary key autoincrement,
    name text unique,
    applied_at timestamp default current_timestamp not null
  )`);
  const applied = new Set(client.prepare('select name from d1_migrations').pluck().all());
  const names = readdirSync(migrationsDirectory)
    .filter((name) => name.endsWith('.sql') && !applied.has(name))
    .sort();
  for (const name of names) {
    client.transaction(() => {
      client.exec(readFileSync(join(migrationsDirectory, name), 'utf8'));
      client.prepare('insert into d1_migrations (name) values (?)').run(name);
    })();
  }
}
