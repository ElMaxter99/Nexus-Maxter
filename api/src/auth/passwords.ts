import { eq } from 'drizzle-orm';
import { passwords } from '../db/schema';
import { sameHash } from '../security/hashing';
import type { Services } from '../services';
import { findAccount, normalize } from './users';

export const KEY_ITERATIONS = 600_000;

export type NewPassword = { salt: string; proof: string };

export async function passwordChallenge({ database, hasher }: Services, identifier: string) {
  const [found, unknownSalt] = await Promise.all([
    findAccount(database, identifier),
    hasher.salt(normalize(identifier)),
  ]);
  return { salt: found?.password?.salt ?? unknownSalt, iterations: KEY_ITERATIONS };
}

export async function matchesPassword(
  { hasher, now }: Services,
  password: typeof passwords.$inferSelect | null | undefined,
  proof: string,
): Promise<boolean> {
  const verifier = await hasher.hash('password', password?.userId ?? '', proof);
  const expired = password?.expiresAt != null && password.expiresAt <= now();
  return sameHash(verifier, password?.verifier ?? '') && !expired;
}

export async function savePassword(
  { database, hasher, now }: Services,
  userId: string,
  { salt, proof }: NewPassword,
  {
    resetByEmail,
    mustChange = false,
    expiresAt = null,
  }: { resetByEmail: boolean; mustChange?: boolean; expiresAt?: Date | null },
) {
  const values = {
    salt,
    verifier: await hasher.hash('password', userId, proof),
    resetByEmail,
    mustChange,
    expiresAt,
    updatedAt: now(),
  };
  await database
    .insert(passwords)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: passwords.userId, set: values });
}

export async function findPassword({ database }: Services, userId: string) {
  const [password] = await database.select().from(passwords).where(eq(passwords.userId, userId));
  return password;
}
