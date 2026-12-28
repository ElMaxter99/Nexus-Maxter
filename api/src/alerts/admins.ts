import { and, eq } from 'drizzle-orm';
import { limits } from '../auth/attempts';
import type { Device } from '../auth/sessions';
import { users } from '../db/schema';
import type { AlertContent } from '../mail/messages';
import type { Services } from '../services';
import { type Alert, queueAlert, sendAlert } from './outbox';

const HOUR = 60 * 60_000;

/** For what has no owner, whoever runs Nexus has to know. */
export async function tellAdmins(
  services: Services,
  alert: { key: string; content: AlertContent },
  send: (services: Services, alert: Alert) => Promise<unknown> = sendAlert,
) {
  const admins = await services.database
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, 'superadmin'), eq(users.status, 'active')));
  for (const { id: userId } of admins) {
    await send(services, { userId, ...alert }).catch(console.error);
  }
}

/** Only the superadmins hear about it, because their account opens all the others. */
export async function tellSignIn(services: Services, userId: string, { device, place }: Device) {
  const user = await findNamed(services, userId);
  if (user?.role !== 'superadmin') return;
  await queueAlert(services, {
    userId,
    key: `signIn:${crypto.randomUUID()}`,
    content: {
      kind: 'signIn',
      username: user.username,
      device,
      place,
      at: services.now().toISOString(),
      path: '/superadmin/settings/account',
    },
  });
}

/** Once an hour for each user, so that somebody who insists does not fill the inbox. */
export async function tellBlocked(
  services: Services,
  userId: string,
  { device, place }: Device,
  until: Date,
) {
  const user = await findNamed(services, userId);
  if (!user) return;
  const at = services.now();
  const alert = {
    key: `blocked:${userId}:${Math.floor(at.getTime() / HOUR)}`,
    content: {
      kind: 'blocked',
      username: user.username,
      attempts: limits.account.max,
      device,
      place,
      at: at.toISOString(),
      until: until.toISOString(),
      path: `/users/${userId}`,
    },
  } as const;
  await tellAdmins(services, alert, queueAlert);
}

async function findNamed({ database }: Services, userId: string) {
  const [user] = await database
    .select({ username: users.username, role: users.role })
    .from(users)
    .where(eq(users.id, userId));
  return user;
}
