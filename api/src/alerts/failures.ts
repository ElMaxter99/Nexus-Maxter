import { and, asc, eq, lte } from 'drizzle-orm';
import { failureAlerts, users } from '../db/schema';
import { type FailureContent, failureMessage } from '../mail/messages';
import { sendMail } from '../mail/settings';
import type { Services } from '../services';
import { readPreferences } from './preferences';

export type DeploymentFailure = Omit<FailureContent, 'failedAt'> & {
  userId: string;
  deploymentId: string;
  failedAt: Date;
};

type Alert = typeof failureAlerts.$inferSelect;

const MINUTE = 60_000;
const LEASE_MINUTES = 5;
const RETRY_MINUTES = [1, 5, 15, 60, 240];
const LOG_LINES = 12;
const LOG_LINE_LENGTH = 300;
const BATCH = 5;

export async function notifyDeploymentFailure(
  services: Services,
  { userId, deploymentId, failedAt, log, ...details }: DeploymentFailure,
) {
  const preferences = await readPreferences(services, userId);
  if (!preferences[details.environment === 'pro' ? 'proFailure' : 'preFailure']) return;
  const time = services.now();
  const [alert] = await services.database
    .insert(failureAlerts)
    .values({
      userId,
      deploymentId,
      content: {
        ...details,
        failedAt: failedAt.toISOString(),
        log: log
          .slice(-LOG_LINES)
          .map((line) => ({ ...line, text: line.text.slice(0, LOG_LINE_LENGTH) })),
      },
      attempts: 0,
      attemptAt: time,
      createdAt: time,
    })
    .onConflictDoNothing()
    .returning();
  if (alert) await deliver(services, alert);
}

export async function deliverFailureAlerts(services: Services) {
  const due = await services.database
    .select()
    .from(failureAlerts)
    .where(lte(failureAlerts.attemptAt, services.now()))
    .orderBy(asc(failureAlerts.attemptAt))
    .limit(BATCH);
  for (const alert of due) await deliver(services, alert);
}

async function deliver(services: Services, alert: Alert) {
  const claimed = await claim(services, alert);
  if (!claimed?.content) return;
  const { content } = claimed;
  const [user] = await services.database.select().from(users).where(eq(users.id, claimed.userId));
  if (user?.status !== 'active') return finish(services, claimed);
  try {
    const { origin, now } = services;
    await sendMail(services, user.email, async () =>
      failureMessage(content, { origin, now: now() }),
    );
  } catch (error) {
    console.error('Failure alert not sent', error);
    const minutes = RETRY_MINUTES[claimed.attempts - 1];
    if (minutes) return postpone(services, claimed, minutes);
  }
  await finish(services, claimed);
}

async function claim(services: Services, alert: Alert) {
  if (!alert.attemptAt) return undefined;
  const [claimed] = await services.database
    .update(failureAlerts)
    .set({
      attempts: alert.attempts + 1,
      attemptAt: new Date(services.now().getTime() + LEASE_MINUTES * MINUTE),
    })
    .where(and(sameAlert(alert), eq(failureAlerts.attemptAt, alert.attemptAt)))
    .returning();
  return claimed;
}

async function postpone({ database, now }: Services, alert: Alert, minutes: number) {
  await database
    .update(failureAlerts)
    .set({ attemptAt: new Date(now().getTime() + minutes * MINUTE) })
    .where(sameAlert(alert));
}

async function finish({ database }: Services, alert: Alert) {
  await database
    .update(failureAlerts)
    .set({ content: null, attemptAt: null })
    .where(sameAlert(alert));
}

function sameAlert({ userId, deploymentId }: Alert) {
  return and(eq(failureAlerts.userId, userId), eq(failureAlerts.deploymentId, deploymentId));
}
