import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import BetterSqlite from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/d1';
import { getPlatformProxy } from 'wrangler';
import * as schema from '../src/db/schema';
import {
  openDatabase,
  prepareDump,
  restoreDatabase,
  temporaryTables,
} from '../src/runtime/node-database';
import { seedActivity, seedUser } from '../test/fixtures';

const apiDirectory = join(import.meta.dirname, '..');
const wranglerPath = join(apiDirectory, '../node_modules/.bin/wrangler');
const workspace = mkdtempSync(join(tmpdir(), 'nexus-move-'));
const exportPath = join(workspace, 'nexus.sql');
const sqlitePath = join(workspace, 'nexus.sqlite');
const restorePath = join(workspace, 'restore.sql');
const statePath = join(workspace, '.wrangler/state');
const restoredStatePath = join(workspace, 'restored');

function wrangler(...args: string[]) {
  execFileSync(wranglerPath, ['d1', ...args, '--local'], {
    cwd: workspace,
    stdio: ['ignore', 'ignore', 'inherit'],
    env: {
      ...process.env,
      CI: 'true',
      WRANGLER_SEND_METRICS: 'false',
      WRANGLER_HIDE_BANNER: 'true',
    },
  });
}

async function withD1<Result>(path: string, use: (binding: D1Database) => Promise<Result>) {
  const platform = await getPlatformProxy<Env>({
    configPath: join(workspace, 'wrangler.jsonc'),
    persist: { path: join(path, 'v3') },
  });
  try {
    return await use(platform.env.DB);
  } finally {
    await platform.dispose();
  }
}

async function seed(binding: D1Database) {
  const database = drizzle(binding, { schema });
  await seedUser(database, 'ana');
  await seedUser(database, 'leo');
  await seedActivity(database, 'ana');
}

async function readTables(binding: D1Database) {
  const content: Record<string, unknown[]> = {};
  for (const table of await tableNames(binding)) {
    const { results } = await binding.prepare(`select * from "${table}" order by rowid`).all();
    content[table] = results;
  }
  return content;
}

async function tableNames(database: D1Database) {
  const { results } = await database
    .prepare(
      `select name from sqlite_master where type = 'table'
       and name not like 'sqlite_%' and name not like '\\_cf\\_%' escape '\\' order by name`,
    )
    .all<{ name: string }>();
  return results.map(({ name }) => name);
}

try {
  for (const name of ['wrangler.jsonc', 'migrations']) {
    cpSync(join(apiDirectory, name), join(workspace, name), { recursive: true });
  }
  wrangler('migrations', 'apply', 'nexus');
  await withD1(statePath, seed);
  const source = await withD1(statePath, readTables);
  wrangler('export', 'nexus', '--output', exportPath);

  restoreDatabase(sqlitePath, readFileSync(exportPath, 'utf8'));
  openDatabase(sqlitePath).close();

  const moved = new BetterSqlite(sqlitePath, { readonly: true });
  if (moved.pragma('integrity_check', { simple: true }) !== 'ok') throw new Error('Damaged copy');
  for (const [table, rows] of Object.entries(source)) {
    const movedRows = moved.prepare(`select * from "${table}" order by rowid`).all();
    if (!isDeepStrictEqual(movedRows.map(plain), rows.map(plain))) {
      throw new Error(`Table ${table} differs after the move`);
    }
    console.log(`${table}: ${rows.length}`);
  }

  writeFileSync(restorePath, prepareDump(readFileSync(exportPath, 'utf8')));
  wrangler('execute', 'nexus', '--persist-to', restoredStatePath, '--file', restorePath);
  wrangler('migrations', 'apply', 'nexus', '--persist-to', restoredStatePath);
  const kept = { ...source, ...Object.fromEntries(temporaryTables.map((table) => [table, []])) };
  if (!isDeepStrictEqual(await withD1(restoredStatePath, readTables), kept)) {
    throw new Error('D1 differs after restoring the export');
  }
  console.log('Restored in D1');
  if (source['users']?.length !== 2) throw new Error('The rehearsal needs data to be meaningful');
  moved.close();
} finally {
  rmSync(workspace, { recursive: true, force: true });
}

function plain(row: unknown) {
  return { ...(row as object) };
}
