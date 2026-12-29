import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { adminAlerts, type alertChannels } from '../db/schema';
import type { AlertContent } from '../mail/messages';
import type { Services } from '../services';

type Channel = (typeof alertChannels)[number];

export const adminPreferencesRequest = z.object({
  failure: z.boolean(),
  approval: z.boolean(),
  installed: z.boolean(),
  access: z.boolean(),
  signIn: z.boolean(),
  blocked: z.boolean(),
});

export type AdminPreferences = z.infer<typeof adminPreferencesRequest>;

const defaults: AdminPreferences = {
  failure: true,
  approval: true,
  installed: true,
  access: true,
  signIn: true,
  blocked: true,
};

export async function readAdminPreferences({ database }: Services, userId: string) {
  const rows = await database.select().from(adminAlerts).where(eq(adminAlerts.userId, userId));
  const chosen = (channel: Channel) =>
    rows.find((row) => row.channel === channel)?.alerts ?? defaults;
  return { mail: chosen('mail'), telegram: chosen('telegram'), push: chosen('push') };
}

export async function saveAdminPreferences(
  { database }: Services,
  userId: string,
  channel: Channel,
  alerts: AdminPreferences,
) {
  await database
    .insert(adminAlerts)
    .values({ userId, channel, alerts })
    .onConflictDoUpdate({ target: [adminAlerts.userId, adminAlerts.channel], set: { alerts } });
}

const topics: Record<AlertContent['kind'], keyof AdminPreferences> = {
  failure: 'failure',
  notDeployed: 'failure',
  notCreated: 'failure',
  approval: 'approval',
  review: 'approval',
  success: 'installed',
  connection: 'access',
  integration: 'access',
  signIn: 'signIn',
  blocked: 'blocked',
};

export const adminTopicOf = ({ kind }: AlertContent) => topics[kind];
