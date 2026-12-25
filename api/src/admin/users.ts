import { asc, eq, or } from 'drizzle-orm';
import { mailInvitation } from '../auth/codes';
import { removePasskeys } from '../auth/passkeys';
import { removeSecondFactor } from '../auth/second-factor';
import { closeSessions } from '../auth/sessions';
import type { User } from '../auth/users';
import { oneTimeCodes, passwords, users } from '../db/schema';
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

export function listUsers({ database }: Services) {
  return database.select(visible).from(users).orderBy(asc(users.username));
}

export async function getUser({ database }: Services, id: string) {
  const [user] = await database.select().from(users).where(eq(users.id, id));
  if (!user) throw new Problem('notFound');
  return user;
}

export async function getVisibleUser({ database }: Services, id: string) {
  const [user] = await database.select(visible).from(users).where(eq(users.id, id));
  if (!user) throw new Problem('notFound');
  return user;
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

export async function resetPassword(services: Services, user: User) {
  if (user.status === 'disabled' || !user.email) throw new Problem('forbidden');
  await mailInvitation(services, user);
  await services.database.delete(passwords).where(eq(passwords.userId, user.id));
  await closeSessions(services, user.id);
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
