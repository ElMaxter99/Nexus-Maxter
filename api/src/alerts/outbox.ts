import { and, asc, eq, lte } from 'drizzle-orm';
import { abandonMail } from '../audit/mails';
import { alerts, users } from '../db/schema';
import { type AlertContent, alertMessage } from '../mail/messages';
import { sendMail } from '../mail/settings';
import type { Services } from '../services';
import { type Preferences, readPreferences } from './preferences';

export type Alert = { userId: string; key: string; content: AlertContent };

type StoredAlert = typeof alerts.$inferSelect;

const MINUTE = 60_000;
const LEASE_MINUTES = 5;
const RETRY_MINUTES = [1, 5, 15, 60, 240];
const BATCH = 2;

export async function sendAlert(services: Services, { userId, key, content }: Alert) {
  const preferences = await readPreferences(services, userId);
  if (!preferences[preferenceFor(content)]) return;
  const time = services.now();
  const [alert] = await services.database
    .insert(alerts)
    .values({ userId, key, content, attempts: 0, attemptAt: time, createdAt: time })
    .onConflictDoNothing()
    .returning();
  if (alert) await deliver(services, alert);
}

export async function skipAlert({ database, now }: Services, userId: string, key: string) {
  await database
    .insert(alerts)
    .values({ userId, key, content: null, attempts: 0, attemptAt: null, createdAt: now() })
    .onConflictDoNothing();
}

function preferenceFor(content: AlertContent): keyof Preferences {
  if (content.kind === 'connection') return 'connections';
  const { kind, environment } = content;
  if (kind === 'approval') return 'approvalPending';
  if (kind === 'success') return 'success';
  return environment === 'pro' ? 'proFailure' : 'preFailure';
}

export async function deliverAlerts(services: Services) {
  const due = await services.database
    .select()
    .from(alerts)
    .where(lte(alerts.attemptAt, services.now()))
    .orderBy(asc(alerts.attemptAt))
    .limit(BATCH);
  for (const alert of due) await deliver(services, alert);
}

async function deliver(services: Services, alert: StoredAlert) {
  const claimed = await claim(services, alert);
  if (!claimed?.content) return;
  const { content } = claimed;
  const [user] = await services.database.select().from(users).where(eq(users.id, claimed.userId));
  const email = user?.status === 'active' && user.email;
  if (!email) {
    await abandonMail(services, claimed.userId, claimed.key);
    return finish(services, claimed);
  }
  const minutes = RETRY_MINUTES[claimed.attempts - 1];
  try {
    const { origin, now } = services;
    await sendMail(
      services,
      {
        userId: claimed.userId,
        to: email,
        kind: 'alert',
        alert: { key: claimed.key, content, willRetry: minutes !== undefined },
      },
      async () => alertMessage(content, { origin, now: now() }),
    );
  } catch (error) {
    console.error('Alert not sent', error);
    if (minutes) return postpone(services, claimed, minutes);
  }
  await finish(services, claimed);
}

async function claim(services: Services, alert: StoredAlert) {
  if (!alert.attemptAt) return undefined;
  const [claimed] = await services.database
    .update(alerts)
    .set({
      attempts: alert.attempts + 1,
      attemptAt: new Date(services.now().getTime() + LEASE_MINUTES * MINUTE),
    })
    .where(and(sameAlert(alert), eq(alerts.attemptAt, alert.attemptAt)))
    .returning();
  return claimed;
}

async function postpone({ database, now }: Services, alert: StoredAlert, minutes: number) {
  await database
    .update(alerts)
    .set({ attemptAt: new Date(now().getTime() + minutes * MINUTE) })
    .where(sameAlert(alert));
}

async function finish({ database }: Services, alert: StoredAlert) {
  await database.update(alerts).set({ content: null, attemptAt: null }).where(sameAlert(alert));
}

function sameAlert({ userId, key }: StoredAlert) {
  return and(eq(alerts.userId, userId), eq(alerts.key, key));
}
