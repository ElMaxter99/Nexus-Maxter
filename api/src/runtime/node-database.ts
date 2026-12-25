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

/** What a copy must not bring back: sessions already closed, codes already used. */
export const temporaryTables = [
  'sessions',
  'phone_access_requests',
  'one_time_codes',
  'passkey_challenges',
  'attempts',
];

/** Rewrites a D1 export so that D1 can load it: every table goes after the ones it refers to. */
export function prepareDump(dump: string): string {
  const client = new BetterSqlite(':memory:');
  try {
    client.pragma('foreign_keys = OFF');
    client.exec(dump);
    const { tables, others } = readObjects(client);
    const statements = [...tables.keys()].flatMap((table) => [
      tables.get(table) ?? '',
      ...(temporaryTables.includes(table) ? [] : readRows(client, table)),
    ]);
    return `${[...statements, ...others].join(';\n')};\n`;
  } finally {
    client.close();
  }
}

function readObjects(client: BetterSqlite.Database) {
  const objects = client
    .prepare(
      "select type, name, sql from sqlite_master where sql is not null and name not like 'sqlite_%'",
    )
    .all() as { type: string; name: string; sql: string }[];
  const pending = new Map(
    objects.filter(({ type }) => type === 'table').map(({ name, sql }) => [name, sql]),
  );
  const tables = new Map<string, string>();
  while (pending.size > 0) {
    const ready = [...pending].filter(([name]) =>
      (client.pragma(`foreign_key_list("${name}")`) as { table: string }[]).every(
        ({ table }) => table === name || !pending.has(table),
      ),
    );
    if (ready.length === 0) throw new Error('The tables refer to each other in a circle');
    for (const [name, sql] of ready) {
      tables.set(name, sql);
      pending.delete(name);
    }
  }
  return { tables, others: objects.filter(({ type }) => type !== 'table').map(({ sql }) => sql) };
}

function readRows(client: BetterSqlite.Database, table: string) {
  const columns = (client.pragma(`table_info("${table}")`) as { name: string }[]).map(
    ({ name }) => `"${name}"`,
  );
  const values = columns.map((column) => `quote(${column})`).join(` || ',' || `);
  return client
    .prepare(`select ${values} from "${table}" order by rowid`)
    .pluck()
    .all()
    .map((row) => `INSERT INTO "${table}" (${columns.join(',')}) VALUES (${row})`);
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
