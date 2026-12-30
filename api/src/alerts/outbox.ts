import { and, asc, eq, lte } from 'drizzle-orm';
import { abandonMail } from '../audit/mails';
import type { User } from '../auth/users';
import { alertChannels, alerts, users } from '../db/schema';
import { Problem } from '../http/problem';
import { readIntegration } from '../integrations/settings';
import { type AlertContent, alertMessage } from '../mail/messages';
import { sendMail } from '../mail/settings';
import { sendMessage } from '../providers/telegram';
import { listOpenDevices, readPushPreferences } from '../push/devices';
import { pushText } from '../push/message';
import { pushToDevices } from '../push/send';
import type { Services } from '../services';
import {
  findAccount,
  type LostAccount,
  markLost,
  type TelegramAccount,
  updateAccount,
  wantsProject,
} from '../telegram/accounts';
import { telegramMessage } from '../telegram/message';
import { pickPhrase } from '../telegram/phrases';
import { adminTopicOf, readAdminPreferences } from './admin-preferences';
import { type Preferences, readPreferences } from './preferences';

/** Without a project it concerns the whole account. */
export type Alert = { userId: string; key: string; projectId?: string; content: AlertContent };
type Channel = (typeof alertChannels)[number];

type StoredAlert = typeof alerts.$inferSelect;

const MINUTE = 60_000;
const LEASE_MINUTES = 5;
const RETRY_MINUTES = [1, 5, 15, 60, 240];
const BATCH = 2;

export async function sendAlert(services: Services, alert: Alert) {
  for (const queued of await queueAlert(services, alert)) await deliver(services, queued);
}

/** Leaves it for the next scheduled work. */
export async function queueAlert(services: Services, alert: Alert): Promise<StoredAlert[]> {
  const { userId, key, content } = alert;
  const channels = await channelsFor(services, alert);
  if (channels.length === 0) return [];
  const time = services.now();
  return services.database
    .insert(alerts)
    .values(
      channels.map((channel) => ({
        userId,
        channel,
        key,
        content,
        attempts: 0,
        attemptAt: time,
        createdAt: time,
      })),
    )
    .onConflictDoNothing()
    .returning();
}

async function channelsFor(services: Services, alert: Alert) {
  const [user] = await services.database
    .select({ role: users.role })
    .from(users)
    .where(eq(users.id, alert.userId));
  return user?.role === 'superadmin'
    ? adminChannelsFor(services, alert)
    : userChannelsFor(services, alert);
}

async function adminChannelsFor(services: Services, { userId, content }: Alert) {
  const topic = adminTopicOf(content);
  const [chosen, telegram, devices] = await Promise.all([
    readAdminPreferences(services, userId),
    findAccount(services, userId),
    listOpenDevices(services, userId),
  ]);
  const works: Record<Channel, boolean> = {
    mail: true,
    telegram: !!telegram && isReachable(telegram),
    push: devices.length > 0,
  };
  const broken = content.kind === 'integration' ? content.provider : undefined;
  return alertChannels.filter(
    (channel) => works[channel] && chosen[channel][topic] && channel !== broken,
  );
}

async function userChannelsFor(services: Services, { userId, projectId, content }: Alert) {
  const preference = preferenceFor(content);
  if (!preference) return [];
  const [mail, telegram, push, devices] = await Promise.all([
    readPreferences(services, userId),
    findAccount(services, userId),
    readPushPreferences(services, userId),
    listOpenDevices(services, userId),
  ]);
  const always = content.kind === 'success' && content.automatic;
  const channels: Channel[] = always || mail[preference] ? ['mail'] : [];
  if (
    telegram &&
    isReachable(telegram) &&
    (always || telegram.alerts[preference]) &&
    (!projectId || (await wantsProject(services, userId, projectId)))
  ) {
    channels.push('telegram');
  }
  if (devices.length > 0 && (always || push[preference])) channels.push('push');
  return channels;
}

export async function hasOtherChannel(services: Services, userId: string) {
  const [telegram, devices] = await Promise.all([
    findAccount(services, userId),
    listOpenDevices(services, userId),
  ]);
  return (!!telegram && isReachable(telegram)) || devices.length > 0;
}

const isReachable = ({ enabled, lostAccessAt }: TelegramAccount) => enabled && !lostAccessAt;

export async function skipAlert({ database, now }: Services, userId: string, key: string) {
  await database
    .insert(alerts)
    .values(
      alertChannels.map((channel) => ({
        userId,
        channel,
        key,
        content: null,
        attempts: 0,
        attemptAt: null,
        createdAt: now(),
      })),
    )
    .onConflictDoNothing();
}

function preferenceFor(content: AlertContent): keyof Preferences | undefined {
  if (content.kind === 'connection') return 'connections';
  if (!('environment' in content)) return undefined;
  const { kind, environment } = content;
  if (kind === 'approval' || kind === 'review') return 'approvalPending';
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
  const minutes = RETRY_MINUTES[claimed.attempts - 1];
  try {
    await send[claimed.channel](services, {
      user: user?.status === 'active' ? user : undefined,
      alert: { ...claimed, content },
      willRetry: minutes !== undefined,
    });
  } catch (error) {
    console.error('Alert not sent', error);
    if (minutes) return postpone(services, claimed, minutes);
  }
  await finish(services, claimed);
}

type Delivery = {
  user: typeof users.$inferSelect | undefined;
  alert: StoredAlert & { content: AlertContent };
  willRetry: boolean;
};

const send: Record<Channel, (services: Services, delivery: Delivery) => Promise<void>> = {
  async mail(services, { user, alert: { userId, key, content }, willRetry }) {
    if (!user?.email) return abandonMail(services, userId, key);
    const { origin, now } = services;
    await sendMail(
      services,
      { userId, to: user.email, kind: 'alert', alert: { key, content, willRetry } },
      async () => alertMessage(content, { origin, now: now() }),
    );
  },

  async telegram(services, { user, alert: { content } }) {
    const account = user && (await findAccount(services, user.id));
    if (!account || !isReachable(account)) return;
    const { html, button } = telegramMessage(
      content,
      services,
      await pickPhrase(services, account, content),
    );
    await writeTo(services, account, html, button);
  },

  async push(services, { user, alert: { key, content } }) {
    if (user) await pushToDevices(services, user.id, pushText(content, key, services));
  },
};

export async function sendTelegramTest(services: Services, userId: string) {
  const account = await findAccount(services, userId);
  if (account && isReachable(account)) await writeTo(services, account, '<b>Aviso de prueba</b>');
}

export const sendPushTest = (services: Services, { id, role }: Pick<User, 'id' | 'role'>) =>
  pushToDevices(services, id, {
    title: 'Aviso de prueba',
    body: 'Nexus',
    path: `${role === 'superadmin' ? '/superadmin' : ''}/settings/alerts`,
    tag: 'test',
  });

async function writeTo(
  services: Services,
  { userId, chatId }: TelegramAccount,
  html: string,
  button?: { text: string; url: string },
) {
  const bot = await readIntegration(services, 'telegram');
  if (!bot) return;
  try {
    await sendMessage(bot, chatId, html, button);
  } catch (error) {
    if (!(error instanceof Problem && error.details.reason === 'permissions')) throw error;
    for (const lost of await markLost(services, chatId))
      await sendAlert(services, await lostTelegram(services, lost));
    return;
  }
  await updateAccount(services, userId, { lastAlertAt: services.now() });
}

/** Goes out only by mail, because Telegram is what has just been lost. */
export async function lostTelegram(
  { database }: Services,
  { userId, name, lostAccessAt }: LostAccount,
): Promise<Alert> {
  const [user] = await database
    .select({ role: users.role })
    .from(users)
    .where(eq(users.id, userId));
  return {
    userId,
    key: `connection:telegram:lostAccess:${lostAccessAt.getTime()}`,
    content: {
      kind: 'connection',
      event: 'lostAccess',
      provider: 'telegram',
      account: name,
      uses: [],
      at: lostAccessAt.toISOString(),
      path:
        user?.role === 'superadmin'
          ? '/superadmin/settings/alerts/telegram/connect'
          : '/connections/telegram/connect',
    },
  };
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

function sameAlert({ userId, channel, key }: StoredAlert) {
  return and(eq(alerts.userId, userId), eq(alerts.channel, channel), eq(alerts.key, key));
}
