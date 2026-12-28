import { eq } from 'drizzle-orm';
import { pushDevices, pushKeys } from '../db/schema';
import { createPushKey, type PushKey } from '../providers/web-push';
import type { Services } from '../services';

const ID = 'nexus';
const CONTEXT = { use: 'push' } as const;

/** It is made the first time it is needed, and every browser subscribes with it. */
export async function pushKey(services: Services): Promise<PushKey> {
  const { database, cipher } = services;
  const stored = await readKey(services);
  if (stored) return stored;
  const { publicKey, privateKey } = await createPushKey();
  await database
    .insert(pushKeys)
    .values({
      id: ID,
      publicKey,
      encryptedKey: await cipher.encrypt(JSON.stringify(privateKey), CONTEXT),
    })
    .onConflictDoNothing();
  return (await readKey(services)) ?? { publicKey, privateKey };
}

async function readKey({ database, cipher }: Services): Promise<PushKey | undefined> {
  const [stored] = await database.select().from(pushKeys).where(eq(pushKeys.id, ID));
  if (!stored) return undefined;
  const opened = await cipher.open(stored.encryptedKey, CONTEXT);
  if (opened) return { publicKey: stored.publicKey, privateKey: JSON.parse(opened) };
  await database.delete(pushDevices);
  await database.delete(pushKeys);
  return undefined;
}
