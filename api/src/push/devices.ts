import { and, desc, eq, getTableColumns, gt, inArray, ne } from 'drizzle-orm';
import type { Preferences } from '../alerts/preferences';
import { pushDevices, pushPreferences, sessions } from '../db/schema';
import { Problem } from '../http/problem';
import type { PushTarget } from '../providers/web-push';
import { encodeBase64Url } from '../security/encoding';
import type { Services } from '../services';

const MAX_DEVICES = 10;

const defaults: Preferences = {
  proFailure: true,
  preFailure: true,
  approvalPending: true,
  connections: true,
  success: true,
};

export async function readPushPreferences({ database }: Services, userId: string) {
  const [row] = await database
    .select()
    .from(pushPreferences)
    .where(eq(pushPreferences.userId, userId));
  return row?.alerts ?? defaults;
}

export async function savePushPreferences(
  { database }: Services,
  userId: string,
  alerts: Preferences,
) {
  await database
    .insert(pushPreferences)
    .values({ userId, alerts })
    .onConflictDoUpdate({ target: pushPreferences.userId, set: { alerts } });
}

export const listDevices = ({ database }: Services, userId: string) =>
  database
    .select()
    .from(pushDevices)
    .where(eq(pushDevices.userId, userId))
    .orderBy(desc(pushDevices.createdAt));

/** The ones whose session is open. The rest wait until someone signs in on them again. */
export const listOpenDevices = ({ database, now }: Services, userId: string) =>
  database
    .select(getTableColumns(pushDevices))
    .from(pushDevices)
    .innerJoin(sessions, eq(sessions.id, pushDevices.sessionId))
    .where(
      and(
        eq(pushDevices.userId, userId),
        eq(sessions.userId, userId),
        eq(sessions.stage, 'active'),
        gt(sessions.expiresAt, now()),
      ),
    );

export async function addDevice(
  services: Services,
  { userId, sessionId, name }: { userId: string; sessionId: string; name: string },
  target: PushTarget,
) {
  const { database, now } = services;
  const device = { sessionId, name, ...target };
  await database
    .insert(pushDevices)
    .values({ userId, id: await deviceId(target.endpoint), ...device, createdAt: now() })
    .onConflictDoUpdate({ target: [pushDevices.userId, pushDevices.id], set: device });
  const oldest = (await listDevices(services, userId)).slice(MAX_DEVICES);
  for (const { id } of oldest) await dropDevice(services, userId, id);
}

/** Signing in again opens another session, and the device follows it. */
export async function followSession(
  { database }: Services,
  { userId, sessionId }: { userId: string; sessionId: string },
  id: string,
) {
  await database.update(pushDevices).set({ sessionId }).where(isDevice(userId, id));
}

export async function moveDevices({ database }: Services, from: string[], sessionId: string) {
  await database.update(pushDevices).set({ sessionId }).where(inArray(pushDevices.sessionId, from));
}

export async function removeDevice(services: Services, userId: string, id: string) {
  if (!(await dropDevice(services, userId, id))) throw new Problem('notFound');
}

export async function dropDevice({ database }: Services, userId: string, id: string) {
  const removed = await database.delete(pushDevices).where(isDevice(userId, id)).returning();
  return removed.length > 0;
}

/** A device that is signed out gets no more alerts. */
export async function dropSessionDevices(
  { database }: Services,
  userId: string,
  sessionId: string,
) {
  await database
    .delete(pushDevices)
    .where(and(eq(pushDevices.userId, userId), eq(pushDevices.sessionId, sessionId)));
}

export async function dropOtherDevices({ database }: Services, userId: string, sessionId: string) {
  await database
    .delete(pushDevices)
    .where(and(eq(pushDevices.userId, userId), ne(pushDevices.sessionId, sessionId)));
}

const isDevice = (userId: string, id: string) =>
  and(eq(pushDevices.userId, userId), eq(pushDevices.id, id));

/** The page works out the same one to know which of them it is. */
async function deviceId(endpoint: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
  return encodeBase64Url(new Uint8Array(hash));
}
