import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import BetterSqlite from 'better-sqlite3';
import { accountEmail, accountName } from '../src/admin/routes';
import { INVITATION_MINUTES } from '../src/auth/codes';
import { openDatabase } from '../src/runtime/node-database';
import { Hasher } from '../src/security/hashing';
import { randomDigits } from '../src/security/random';

type Account = { username: string; email: string; role: 'superadmin' | 'user' };
type Execute = (statement: string) => Record<string, unknown>[];

const { values } = parseArgs({
  options: {
    superadmin: { type: 'string' },
    user: { type: 'string', multiple: true, default: [] },
    sqlite: { type: 'string' },
    remote: { type: 'boolean', default: false },
    reset: { type: 'boolean', default: false },
  },
});
const accessKey = process.env['ACCESS_KEY'];
if (!values.superadmin || !accessKey) {
  console.error(
    'ACCESS_KEY=… npm run accounts:create -w api -- --superadmin name=email [--user name=email] [--reset] [--sqlite path | --remote]',
  );
  process.exit(1);
}

const accounts = [
  parseAccount(values.superadmin, 'superadmin'),
  ...values.user.map((value) => parseAccount(value, 'user')),
];
const execute = values.sqlite ? sqliteExecutor(values.sqlite) : d1Executor(values.remote);
const hasher = await Hasher.fromBase64Key(accessKey);

for (const account of accounts) {
  const id = createAccount(execute, account);
  console.log(`${account.username}: ${account.role}`);
  if (account.role === 'superadmin') {
    if (values.reset) removeAccess(execute, id);
    console.log(`Code: ${await createFirstCode(execute, hasher, id)} (valid for 24 hours)`);
  }
}

function parseAccount(value: string, role: Account['role']): Account {
  const [username, email] = value.split(/=(.*)/);
  return { username: accountName.parse(username), email: accountEmail.parse(email), role };
}

function createAccount(execute: Execute, { username, email, role }: Account): string {
  execute(
    `insert into users (id, username, email, role, status, created_at)
     values (${quote(crypto.randomUUID())}, ${quote(username)}, ${quote(email)}, ${quote(role)}, 'invited', ${Date.now()})
     on conflict do nothing`,
  );
  const [user] = execute(
    `select id from users where username = ${quote(username)} and email = ${quote(email)}
     and role = ${quote(role)} and status <> 'disabled'`,
  );
  if (!user) throw new Error(`Another account already uses the name or email of ${username}`);
  return String(user['id']);
}

/** The way back in for a superadmin without second factor: nobody else can reset it. */
function removeAccess(execute: Execute, userId: string) {
  execute(`update users set second_factor = null where id = ${quote(userId)}`);
  for (const table of [
    'passwords',
    'authenticator_apps',
    'recovery_codes',
    'passkeys',
    'sessions',
  ]) {
    execute(`delete from ${table} where user_id = ${quote(userId)}`);
  }
}

async function createFirstCode(execute: Execute, hasher: Hasher, userId: string) {
  const code = randomDigits();
  const hash = await hasher.hash('code', userId, 'access', code);
  const now = Date.now();
  execute(
    `insert or replace into one_time_codes
     (user_id, purpose, code_hash, proves_email, created_at, expires_at)
     values (${quote(userId)}, 'access', ${quote(hash)}, 0, ${now}, ${now + INVITATION_MINUTES * 60_000})`,
  );
  return code;
}

function sqliteExecutor(path: string): Execute {
  openDatabase(path).close();
  const client = new BetterSqlite(path);
  return (statement) => {
    const prepared = client.prepare(statement);
    if (prepared.reader) return prepared.all() as Record<string, unknown>[];
    prepared.run();
    return [];
  };
}

function d1Executor(remote: boolean): Execute {
  const apiDirectory = join(import.meta.dirname, '..');
  return (statement) => {
    const output = execFileSync(
      join(apiDirectory, '../node_modules/.bin/wrangler'),
      ['d1', 'execute', 'nexus', remote ? '--remote' : '--local', '--json', '--command', statement],
      { cwd: apiDirectory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
    );
    return JSON.parse(output)[0].results;
  };
}

function quote(value: string) {
  return `'${value.replaceAll("'", "''")}'`;
}
