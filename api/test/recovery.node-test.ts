import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createCode } from '../src/auth/codes';
import { openSession } from '../src/auth/sessions';
import {
  attempts,
  authenticatorApps,
  oneTimeCodes,
  passkeys,
  passwords,
  sessions,
  users,
} from '../src/db/schema';
import { openDatabase, prepareDump, restoreDatabase } from '../src/runtime/node-database';
import { addUser, Browser, createTestServices } from './support';

const apiDirectory = join(import.meta.dirname, '..');
let directory: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'nexus-recovery-'));
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

describe('a superadmin without second factor', () => {
  it('gets back in with a new code, and only that account changes', async () => {
    const path = join(directory, 'nexus.sqlite');
    const database = openDatabase(path);
    const { services, clock } = await createTestServices(database);
    clock.now = new Date();
    const values = { status: 'active', secondFactor: 'app' } as const;
    for (const [name, role] of [
      ['root', 'superadmin'],
      ['ana', 'user'],
    ] as const) {
      const userId = await addUser(services, name, { ...values, role });
      await openSession(services, userId, 'active', 'password', { device: 'Mac', place: null });
      const password = { salt: 's', verifier: 'v', resetByEmail: false };
      await database.insert(passwords).values({ ...password, userId, updatedAt: clock.now });
      await database.insert(authenticatorApps).values({ userId, encryptedSecret: 'x' });
      await database.insert(passkeys).values({
        id: name,
        userId,
        name,
        kind: 'phone',
        publicKey: 'x',
        counter: 0,
        transports: [],
        createdAt: clock.now,
      });
      await createCode(services, userId, 'recovery', { minutes: 10, provesEmail: true });
      await database.insert(attempts).values({
        key: `code:${userId}`,
        count: 100,
        resetsAt: new Date(clock.now.getTime() + 60_000),
      });
    }

    const output = execFileSync(
      join(apiDirectory, '../node_modules/.bin/tsx'),
      [
        join(apiDirectory, 'scripts/create-accounts.ts'),
        ...['--superadmin', 'root=root@example.com', '--reset', '--sqlite', path],
      ],
      { encoding: 'utf8', env: { ...process.env, ACCESS_KEY: btoa('a'.repeat(32)) } },
    );

    for (const table of [passwords, authenticatorApps, passkeys, sessions]) {
      const rows = await database.select({ userId: table.userId }).from(table);
      expect(rows).toEqual([{ userId: 'ana-id' }]);
    }
    const codes = await database
      .select({ userId: oneTimeCodes.userId, purpose: oneTimeCodes.purpose })
      .from(oneTimeCodes)
      .orderBy(oneTimeCodes.userId);
    expect(codes).toEqual([
      { userId: 'ana-id', purpose: 'recovery' },
      { userId: 'root-id', purpose: 'access' },
    ]);
    expect(await database.select({ key: attempts.key }).from(attempts)).toEqual([
      { key: 'code:ana-id' },
    ]);
    const factors = await database.select({ factor: users.secondFactor }).from(users);
    expect(factors).toEqual([{ factor: null }, { factor: 'app' }]);
    const browser = new Browser(services);
    const code = /Code: (\d{6})/.exec(output)?.[1];
    const login = await browser.post('/auth/code/login', { identifier: 'root', code });
    expect(login.body).toEqual({ stage: 'setup' });
    expect((await browser.get('/auth/session')).body.missing).toEqual({
      password: true,
      secondFactor: true,
    });
    database.close();
  });
});

it('sorts an export so that every table goes after the ones it refers to', () => {
  const dump = `PRAGMA defer_foreign_keys=TRUE;
    CREATE TABLE a (id integer primary key, b_id integer references b(id), note text);
    INSERT INTO a VALUES (1, 7, 'uno; ''dos''');
    CREATE TABLE b (id integer primary key);
    INSERT INTO b VALUES (7);
    CREATE INDEX a_note ON a (note);`;

  expect(prepareDump(dump)).toBe(
    [
      'CREATE TABLE b (id integer primary key);',
      'INSERT INTO "b" ("id") VALUES (7);',
      'CREATE TABLE a (id integer primary key, b_id integer references b(id), note text);',
      `INSERT INTO "a" ("id","b_id","note") VALUES (1,7,'uno; ''dos''');`,
      'CREATE INDEX a_note ON a (note);\n',
    ].join('\n'),
  );
  expect(() => restoreDatabase(':memory:', dump)).not.toThrow();
});

it('leaves out of a restored copy the sessions and codes it had', () => {
  const dump = `CREATE TABLE sessions (token_hash text);
    INSERT INTO sessions VALUES ('closed later');
    CREATE TABLE users (id text);
    INSERT INTO users VALUES ('ana');`;

  expect(prepareDump(dump)).toBe(
    [
      'CREATE TABLE sessions (token_hash text);',
      'CREATE TABLE users (id text);',
      `INSERT INTO "users" ("id") VALUES ('ana');\n`,
    ].join('\n'),
  );
});
