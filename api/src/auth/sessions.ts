import { and, desc, eq, gt, lte, ne } from 'drizzle-orm';
import { type firstFactors, passwords, type sessionStages, sessions, users } from '../db/schema';
import { dropOtherDevices, dropSessionDevices } from '../push/devices';
import { randomToken } from '../security/random';
import type { Services } from '../services';
import type { User } from './users';

export type Stage = (typeof sessionStages)[number];
export type FirstFactor = (typeof firstFactors)[number];
export type Session = typeof sessions.$inferSelect & { user: User };
export type Device = { device: string; place: string | null };

const MINUTE = 60_000;
const DURATION: Record<Stage, number> = {
  secondFactor: 15 * MINUTE,
  newPassword: 15 * MINUTE,
  changePassword: 15 * MINUTE,
  setup: 60 * MINUTE,
  active: 30 * 24 * 60 * MINUTE,
};
const SEEN_EVERY = 5 * MINUTE;
export const RECENT_HOURS = 12;

export async function openSession(
  { database, hasher, now }: Services,
  userId: string,
  stage: Stage,
  firstFactor: FirstFactor,
  { device, place }: Device,
): Promise<{ id: string; token: string; expiresAt: Date }> {
  const id = crypto.randomUUID();
  const token = randomToken();
  const createdAt = now();
  const expiresAt = new Date(createdAt.getTime() + DURATION[stage]);
  await database.insert(sessions).values({
    tokenHash: await hasher.hash('session', token),
    id,
    userId,
    stage,
    firstFactor,
    device,
    place,
    createdAt,
    lastSeenAt: createdAt,
    verifiedAt: stage === 'active' && firstFactor !== 'phone' ? createdAt : null,
    expiresAt,
  });
  if (stage === 'active') {
    await database
      .update(users)
      .set({ status: 'active', lastAccessAt: createdAt })
      .where(and(eq(users.id, userId), ne(users.status, 'disabled')));
  }
  return { id, token, expiresAt };
}

export async function findSession(
  { database, hasher, now }: Services,
  token: string,
): Promise<Session | undefined> {
  const time = now();
  const [row] = await database
    .select({ session: sessions, user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(
      and(
        eq(sessions.tokenHash, await hasher.hash('session', token)),
        gt(sessions.expiresAt, time),
        ne(users.status, 'disabled'),
      ),
    );
  if (!row) return undefined;
  if (time.getTime() - row.session.lastSeenAt.getTime() > SEEN_EVERY) {
    await database
      .update(sessions)
      .set({ lastSeenAt: time })
      .where(eq(sessions.id, row.session.id));
  }
  return { ...row.session, user: row.user };
}

export async function stageAfterFirstFactor(
  { database }: Services,
  user: User,
  firstFactor: FirstFactor,
): Promise<Stage> {
  if (firstFactor === 'passkey' || firstFactor === 'phone')
    return stageAfterSecondFactor(database, user);
  if (!user.email && !user.secondFactor) return stageAfterSecondFactor(database, user);
  const factorPending = user.secondFactor === 'app' || firstFactor === 'password';
  if (factorPending) return 'secondFactor';
  return stageAfterSecondFactor(database, user);
}

export async function stageAfterSecondFactor(
  database: Services['database'],
  user: User,
): Promise<Stage> {
  const [password] = await database
    .select({ mustChange: passwords.mustChange })
    .from(passwords)
    .where(eq(passwords.userId, user.id));
  if (!user.secondFactor || !password) return 'setup';
  return password.mustChange ? 'changePassword' : 'active';
}

export async function markVerified({ database, now }: Services, session: Session) {
  await database.update(sessions).set({ verifiedAt: now() }).where(eq(sessions.id, session.id));
}

export function isRecent({ now }: Services, session: Session): boolean {
  const age = now().getTime() - (session.verifiedAt?.getTime() ?? 0);
  return age <= RECENT_HOURS * 60 * MINUTE;
}

export async function listSessions({ database, now }: Services, userId: string) {
  return database
    .select()
    .from(sessions)
    .where(
      and(eq(sessions.userId, userId), eq(sessions.stage, 'active'), gt(sessions.expiresAt, now())),
    )
    .orderBy(desc(sessions.lastSeenAt));
}

export async function closeSession(services: Services, userId: string, id: string) {
  await dropSessionDevices(services, userId, id);
  return endSession(services, userId, id);
}

/** Keeps its devices, for the session that replaces it. */
export async function endSession({ database }: Services, userId: string, id: string) {
  const closed = await database
    .delete(sessions)
    .where(and(eq(sessions.userId, userId), eq(sessions.id, id)))
    .returning();
  return closed.length > 0;
}

export async function closeSessions(services: Services, userId: string, exceptId = '') {
  const { database, now } = services;
  const closed = await database
    .delete(sessions)
    .where(and(eq(sessions.userId, userId), ne(sessions.id, exceptId)))
    .returning();
  await dropOtherDevices(services, userId, exceptId);
  return closed.filter(({ stage, expiresAt }) => stage === 'active' && expiresAt > now()).length;
}

export async function purgeSessions({ database, now }: Services) {
  await database.delete(sessions).where(lte(sessions.expiresAt, now()));
}
