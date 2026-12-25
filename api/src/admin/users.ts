import { and, asc, count, eq, gt, inArray, or } from 'drizzle-orm';
import { mailInvitation, mailPasswordReset } from '../auth/codes';
import { countPasskeys, removePasskeys } from '../auth/passkeys';
import { findPassword, type NewPassword, savePassword } from '../auth/passwords';
import { removeSecondFactor } from '../auth/second-factor';
import { closeSession, closeSessions, listSessions } from '../auth/sessions';
import type { User } from '../auth/users';
import { oneTimeCodes, passwords, schedules, sessions, users } from '../db/schema';
import { Problem } from '../http/problem';
import type { Services } from '../services';

const visible = {
  id: users.id,
  username: users.username,
  email: users.email,
  role: users.role,
  status: users.status,
  secondFactor: users.secondFactor,
  lastAccessAt: users.lastAccessAt,
};

const TEMPORARY_PASSWORD_HOURS = 24;

export async function listUsers({ database, now }: Services) {
  const [found, open] = await Promise.all([
    database
      .select({ ...visible, mustChangePassword: passwords.mustChange })
      .from(users)
      .leftJoin(passwords, eq(passwords.userId, users.id))
      .orderBy(asc(users.username)),
    database
      .select({ userId: sessions.userId, total: count() })
      .from(sessions)
      .where(and(eq(sessions.stage, 'active'), gt(sessions.expiresAt, now())))
      .groupBy(sessions.userId),
  ]);
  const totals = new Map(open.map(({ userId, total }) => [userId, total]));
  return found.map(({ mustChangePassword, ...user }) => ({
    ...user,
    mustChangePassword: mustChangePassword ?? false,
    sessions: totals.get(user.id) ?? 0,
  }));
}

export async function getUser({ database }: Services, id: string) {
  const [user] = await database.select().from(users).where(eq(users.id, id));
  if (!user) throw new Problem('notFound');
  return user;
}

export async function getVisibleUser(services: Services, id: string) {
  const { database } = services;
  const [user] = await database
    .select({ ...visible, createdAt: users.createdAt })
    .from(users)
    .where(eq(users.id, id));
  if (!user) throw new Problem('notFound');
  const [password, passkeys, [scheduled]] = await Promise.all([
    findPassword(services, id),
    countPasskeys(services, id),
    database
      .select({ total: count() })
      .from(schedules)
      .where(and(eq(schedules.userId, id), inArray(schedules.status, ['active', 'blocked']))),
  ]);
  return {
    ...user,
    password: password && {
      changedAt: password.updatedAt,
      expiresAt: password.expiresAt,
      mustChange: password.mustChange,
    },
    passkeys,
    schedules: scheduled?.total ?? 0,
  };
}

export async function listUserSessions(services: Services, user: User) {
  const open = await listSessions(services, user.id);
  return open.map(({ id, device, place, lastSeenAt }) => ({ id, device, place, lastSeenAt }));
}

export async function closeUserSessions(services: Services, user: User, sessionId?: string) {
  return sessionId
    ? Number(await closeSession(services, user.id, sessionId))
    : closeSessions(services, user.id);
}

export async function setPassword(
  services: Services,
  user: User,
  password: NewPassword,
  options: { mustChange: boolean; closeSessions: boolean },
) {
  if (user.status === 'disabled') throw new Problem('forbidden');
  await savePassword(services, user.id, password, {
    resetByEmail: false,
    mustChange: options.mustChange,
    expiresAt: options.mustChange
      ? new Date(services.now().getTime() + TEMPORARY_PASSWORD_HOURS * 3600_000)
      : null,
  });
  if (options.closeSessions) await closeSessions(services, user.id);
}

export async function requirePasswordChange({ database }: Services, user: User, required: boolean) {
  const changed = await database
    .update(passwords)
    .set({ mustChange: required, ...(!required && { expiresAt: null }) })
    .where(eq(passwords.userId, user.id))
    .returning({ userId: passwords.userId });
  if (changed.length === 0) throw new Problem('notFound');
}

export async function inviteUser(
  services: Services,
  { username, email, role }: Pick<User, 'username' | 'role'> & { email: string },
) {
  const { database } = services;
  const taken = await database
    .select()
    .from(users)
    .where(or(eq(users.username, username), eq(users.email, email)));
  if (taken.some((user) => user.email === email)) throw new Problem('emailTaken');
  if (taken.length > 0) throw new Problem('usernameTaken');
  const [user] = await database
    .insert(users)
    .values({
      id: crypto.randomUUID(),
      username,
      email,
      role,
      status: 'invited',
      createdAt: services.now(),
    })
    .returning();
  if (!user) throw new Error('The user was not created');
  try {
    await mailInvitation(services, user);
  } catch (error) {
    await database.delete(users).where(eq(users.id, user.id));
    throw error;
  }
  return getVisibleUser(services, user.id);
}

export async function mailPassword(
  services: Services,
  user: User,
  options: { closeSessions: boolean },
) {
  if (user.status === 'disabled') throw new Problem('forbidden');
  const chosen = await findPassword(services, user.id);
  await (chosen ? mailPasswordReset : mailInvitation)(services, user);
  if (options.closeSessions) await closeSessions(services, user.id);
}

export async function resetSecondFactor(services: Services, user: User) {
  if (!user.email) throw new Problem('forbidden');
  await removeSecondFactor(services.database, user.id);
  await removePasskeys(services, user.id);
  await closeSessions(services, user.id);
}

export async function disableUser(services: Services, user: User) {
  await services.database.update(users).set({ status: 'disabled' }).where(eq(users.id, user.id));
  await services.database.delete(oneTimeCodes).where(eq(oneTimeCodes.userId, user.id));
  await closeSessions(services, user.id);
}

export async function enableUser({ database }: Services, user: User) {
  if (user.status !== 'disabled') return;
  const status = user.lastAccessAt ? 'active' : 'invited';
  await database.update(users).set({ status }).where(eq(users.id, user.id));
}
