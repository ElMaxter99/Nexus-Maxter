import { and, eq } from 'drizzle-orm';
import { connections } from '../db/schema';
import { Problem } from '../http/problem';
import { acceptsKey } from '../providers/npm';
import type { Services } from '../services';

type StoredKey = { stageKey?: string; savedAt?: string };

/** The key can only leave versions waiting for approval, and only first versions need it. */
export async function findNpmKey(services: Services, userId: string, connectionId: string) {
  return (await readStoredKey(services, userId, connectionId)).stageKey;
}

export async function saveNpmKey(
  { database, cipher, now }: Services,
  userId: string,
  account: string,
  stageKey: string,
) {
  const own = and(
    eq(connections.userId, userId),
    eq(connections.provider, 'npm'),
    eq(connections.account, account),
  );
  const [connection] = await database.select({ id: connections.id }).from(connections).where(own);
  if (!connection) throw new Problem('notFound');
  if (!(await acceptsKey(stageKey))) {
    throw new Problem('providerRejected', { reason: 'credentials' });
  }
  const stored: StoredKey = { stageKey, savedAt: now().toISOString() };
  const encryptedCredential = await cipher.encrypt(JSON.stringify(stored), {
    userId,
    connectionId: connection.id,
  });
  await database.update(connections).set({ encryptedCredential }).where(own);
}

/** Accepted is null when npm does not answer. */
export async function describeNpmKey(services: Services, userId: string, connectionId: string) {
  const { stageKey, savedAt } = await readStoredKey(services, userId, connectionId);
  if (!stageKey) return null;
  const accepted = await acceptsKey(stageKey).catch((error) => {
    if (error instanceof Problem) return null;
    throw error;
  });
  return { savedAt, accepted };
}

async function readStoredKey(
  { database, cipher }: Services,
  userId: string,
  connectionId: string,
): Promise<StoredKey> {
  const [row] = await database
    .select({ credential: connections.encryptedCredential })
    .from(connections)
    .where(and(eq(connections.userId, userId), eq(connections.id, connectionId)));
  const stored = row && (await cipher.open(row.credential, { userId, connectionId }));
  return stored ? JSON.parse(stored) : {};
}
