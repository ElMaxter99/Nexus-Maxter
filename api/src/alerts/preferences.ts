import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { alertPreferences } from '../db/schema';
import type { Services } from '../services';

export const preferencesRequest = z.object({
  proFailure: z.boolean(),
  preFailure: z.boolean(),
  approvalPending: z.boolean(),
  connections: z.boolean().default(true),
  success: z.boolean(),
});

export type Preferences = z.infer<typeof preferencesRequest>;

const defaults: Preferences = {
  proFailure: true,
  preFailure: true,
  approvalPending: true,
  connections: true,
  success: false,
};

export async function readPreferences({ database }: Services, userId: string) {
  const [row] = await database
    .select()
    .from(alertPreferences)
    .where(eq(alertPreferences.userId, userId));
  if (!row) return defaults;
  const { userId: _, ...preferences } = row;
  return preferences;
}

export async function savePreferences(
  { database }: Services,
  userId: string,
  preferences: Preferences,
) {
  await database
    .insert(alertPreferences)
    .values({ userId, ...preferences })
    .onConflictDoUpdate({ target: alertPreferences.userId, set: preferences });
}
