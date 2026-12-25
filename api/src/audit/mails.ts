import { and, count, eq, gte, lt, type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import { countAttempt, forgetAttempts, limits } from '../auth/attempts';
import type { User } from '../auth/users';
import { type MailReason, mailKinds, mailStatuses, sentMails, users } from '../db/schema';
import { Problem } from '../http/problem';
import { alertMessage, type Message } from '../mail/messages';
import { type AlertMail, type Delivery, sendMail } from '../mail/settings';
import type { Services } from '../services';
import { PAGE_SIZE, periodAndPage } from './paging';

const RETENTION_DAYS = 90;

export const mailQuery = periodAndPage.extend({
  kind: z.enum(mailKinds).optional(),
  status: z.enum(mailStatuses).optional(),
});

const visible = {
  id: sentMails.id,
  user: { id: users.id, username: users.username },
  recipient: sentMails.recipient,
  kind: sentMails.kind,
  subject: sentMails.subject,
  status: sentMails.status,
  reason: sentMails.reason,
  createdAt: sentMails.createdAt,
};

export async function listMails(
  { database }: Services,
  { kind, status, userId, since, before, limit = PAGE_SIZE }: z.infer<typeof mailQuery>,
) {
  const matching = and(
    kind && eq(sentMails.kind, kind),
    userId ? eq(sentMails.userId, userId) : undefined,
    since && gte(sentMails.createdAt, since),
  );
  const [entries, counted] = await Promise.all([
    database
      .select(visible)
      .from(sentMails)
      .leftJoin(users, eq(users.id, sentMails.userId))
      .where(
        and(
          matching,
          status && eq(sentMails.status, status),
          before ? olderThan(before) : undefined,
        ),
      )
      .orderBy(sql`${sentMails.createdAt} desc, ${sentMails.id} desc`)
      .limit(limit),
    database
      .select({ status: sentMails.status, total: count() })
      .from(sentMails)
      .where(matching)
      .groupBy(sentMails.status),
  ]);
  const totalOf = (name: (typeof mailStatuses)[number]) =>
    counted.find((row) => row.status === name)?.total ?? 0;
  return {
    entries,
    totals: { sent: totalOf('sent'), queued: totalOf('queued'), failed: totalOf('failed') },
  };
}

export async function describeMail(services: Services, id: string) {
  const { mail, user } = await findMail(services, id);
  const { alert, alertKey: _, userId: __, attempts, ...rest } = mail;
  const lastAttempt = attempts.at(-1);
  const preview = alert
    ? alertMessage(alert, {
        origin: services.origin,
        now: lastAttempt ? new Date(lastAttempt.at) : mail.createdAt,
      }).preview
    : mail.preview;
  return {
    ...rest,
    user: user && { id: user.id, username: user.username },
    attempts,
    preview,
    canRetry: alert !== null && mail.status === 'failed' && canReceive(user),
  };
}

export async function retryMail(services: Services, id: string) {
  const claim = `mail-retry:${id}`;
  await countAttempt(services, claim, limits.mailRetry);
  try {
    await sendAgain(services, await findMail(services, id));
  } finally {
    await forgetAttempts(services, claim);
  }
  return describeMail(services, id);
}

/** Whether it goes out or not is told by the mail itself. */
async function sendAgain(services: Services, { mail, user }: Awaited<ReturnType<typeof findMail>>) {
  const { alert, alertKey, status } = mail;
  if (!alert || !alertKey || !canReceive(user)) {
    throw new Problem('forbidden');
  }
  if (status !== 'failed') throw new Problem('alreadyDone');
  const { origin, now } = services;
  await sendMail(
    services,
    {
      userId: user.id,
      to: user.email,
      kind: 'alert',
      alert: { key: alertKey, content: alert, willRetry: false },
    },
    async () => alertMessage(alert, { origin, now: now() }),
  ).catch((error) => {
    if (!(error instanceof Problem)) throw error;
  });
}

export async function recordMail(
  { database, now }: Services,
  { userId, to, kind, alert }: Delivery,
  {
    message,
    settings,
    reason,
  }: {
    message: Message;
    settings: Pick<typeof sentMails.$inferInsert, 'sender' | 'provider'> | undefined;
    reason: MailReason | null;
  },
) {
  const time = now();
  const attempt = { at: time.toISOString(), reason };
  const values = {
    recipient: to,
    subject: message.subject,
    sender: settings?.sender ?? null,
    provider: settings?.provider ?? null,
    status: statusOf(reason, alert),
    reason,
  };
  await database
    .insert(sentMails)
    .values({
      ...values,
      id: crypto.randomUUID(),
      userId,
      kind,
      alertKey: alert?.key ?? null,
      alert: alert?.content ?? null,
      preview: alert ? null : message.preview,
      attempts: [attempt],
      createdAt: time,
    })
    .onConflictDoUpdate({
      target: [sentMails.userId, sentMails.alertKey],
      set: {
        ...values,
        attempts: sql`json_insert(${sentMails.attempts}, '$[#]', json(${JSON.stringify(attempt)}))`,
      },
    });
}

/** An alert whose recipient can no longer receive it stops waiting. */
export async function abandonMail({ database }: Services, userId: string, alertKey: string) {
  await database
    .update(sentMails)
    .set({ status: 'failed' })
    .where(
      and(
        eq(sentMails.userId, userId),
        eq(sentMails.alertKey, alertKey),
        eq(sentMails.status, 'queued'),
      ),
    );
}

export async function purgeMails({ database, now }: Services) {
  const limit = new Date(now().getTime() - RETENTION_DAYS * 86_400_000);
  await database.delete(sentMails).where(lt(sentMails.createdAt, limit));
}

function canReceive(user: User | null): user is User & { email: string } {
  return user?.status === 'active' && user.email !== null;
}

function statusOf(reason: MailReason | null, alert?: AlertMail): (typeof mailStatuses)[number] {
  if (!reason) return 'sent';
  return alert?.willRetry ? 'queued' : 'failed';
}

async function findMail({ database }: Services, id: string) {
  const [found] = await database
    .select({ mail: sentMails, user: users })
    .from(sentMails)
    .leftJoin(users, eq(users.id, sentMails.userId))
    .where(eq(sentMails.id, id));
  if (!found) throw new Problem('notFound');
  return found;
}

const olderThan = (id: string): SQL =>
  sql`(${sentMails.createdAt}, ${sentMails.id}) < (select created_at, id from sent_mails where id = ${id})`;
