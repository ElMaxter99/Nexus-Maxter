import { eq, or } from 'drizzle-orm';
import type { Database } from '../db/database';
import { passwords, users } from '../db/schema';

export type User = typeof users.$inferSelect;

export const normalize = (identifier: string) => identifier.trim().toLowerCase();

/** Also finds suspended accounts, so check the credentials before telling anything about it. */
export async function findAccount(database: Database, identifier: string) {
  const value = normalize(identifier);
  const [row] = await database
    .select({ user: users, password: passwords })
    .from(users)
    .leftJoin(passwords, eq(passwords.userId, users.id))
    .where(or(eq(users.username, value), eq(users.email, value)));
  return row;
}

export async function findUser(database: Database, identifier: string) {
  const account = await findAccount(database, identifier);
  return account?.user.status === 'disabled' ? undefined : account;
}

export async function hasPassword(database: Database, userId: string): Promise<boolean> {
  const rows = await database
    .select({ userId: passwords.userId })
    .from(passwords)
    .where(eq(passwords.userId, userId));
  return rows.length > 0;
}
