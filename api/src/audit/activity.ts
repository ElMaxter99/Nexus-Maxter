import { and, eq, gte, lt, type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import { activity, activityAreas, users } from '../db/schema';
import { Problem } from '../http/problem';
import type { Services } from '../services';
import { countRows, PAGE_SIZE, periodAndPage } from './paging';

const RETENTION_DAYS = 365;

export const activityActions = {
  signIn: 'access',
  signOut: 'access',
  password: 'account',
  secondFactor: 'account',
  passkey: 'account',
  sessions: 'account',
  alerts: 'account',
  user: 'users',
  userPassword: 'users',
  settings: 'configuration',
  nexus: 'configuration',
  connection: 'connections',
  project: 'projects',
  deployment: 'deployments',
  schedule: 'deployments',
  rule: 'deployments',
} as const satisfies Record<string, (typeof activityAreas)[number]>;

export type Actor = { userId: string; device: string | null; place: string | null };
export type Change = { before: string | null; after: string | null };
export type ActivityEntry = {
  action: keyof typeof activityActions;
  summary: string;
  failed?: boolean;
  change?: Change | undefined;
  operationId?: string;
};

/** What was done has already happened, so a problem here only reaches the log. */
export async function recordActivity(
  { database, now }: Services,
  { userId, device, place }: Actor,
  { action, summary, failed = false, change, operationId }: ActivityEntry,
) {
  await Promise.resolve(
    database.insert(activity).values({
      id: crypto.randomUUID(),
      userId,
      action,
      area: activityActions[action],
      summary,
      status: failed ? 'failed' : 'succeeded',
      device,
      place,
      change,
      operationId,
      createdAt: now(),
    }),
  ).catch((error) => console.error('Activity not recorded', error));
}

export async function markActivityFailed({ database }: Services, operationId: string) {
  await database
    .update(activity)
    .set({ status: 'failed' })
    .where(eq(activity.operationId, operationId));
}

export const activityQuery = periodAndPage.extend({ area: z.enum(activityAreas).optional() });

const visible = {
  id: activity.id,
  user: { id: users.id, username: users.username },
  action: activity.action,
  area: activity.area,
  summary: activity.summary,
  status: activity.status,
  device: activity.device,
  place: activity.place,
  createdAt: activity.createdAt,
};

export async function listActivity(
  { database }: Services,
  { area, userId, since, before, limit = PAGE_SIZE }: z.infer<typeof activityQuery>,
) {
  const matching = and(
    area && eq(activity.area, area),
    userId ? eq(activity.userId, userId) : undefined,
    since && gte(activity.createdAt, since),
  );
  const [entries, total] = await Promise.all([
    database
      .select(visible)
      .from(activity)
      .leftJoin(users, eq(users.id, activity.userId))
      .where(and(matching, before ? olderThan(before) : undefined))
      .orderBy(sql`${activity.createdAt} desc, ${activity.id} desc`)
      .limit(limit),
    countRows(database, activity, matching),
  ]);
  return { entries, total };
}

export async function describeActivity({ database }: Services, id: string) {
  const [entry] = await database
    .select({ ...visible, change: activity.change })
    .from(activity)
    .leftJoin(users, eq(users.id, activity.userId))
    .where(eq(activity.id, id));
  if (!entry) throw new Problem('notFound');
  return entry;
}

export async function purgeActivity({ database, now }: Services) {
  const limit = new Date(now().getTime() - RETENTION_DAYS * 86_400_000);
  await database.delete(activity).where(lt(activity.createdAt, limit));
}

const olderThan = (id: string): SQL =>
  sql`(${activity.createdAt}, ${activity.id}) < (select created_at, id from activity where id = ${id})`;
