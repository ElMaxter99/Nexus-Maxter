import { and, asc, eq, isNotNull, isNull, lte, or } from 'drizzle-orm';
import { tellAdmins } from '../alerts/admins';
import { queueAlert } from '../alerts/outbox';
import { type integrationProviders, integrations, mailSettings } from '../db/schema';
import { Problem } from '../http/problem';
import type { IntegrationAlert } from '../mail/messages';
import { verifyApp } from '../providers/github';
import { readBot } from '../providers/telegram';
import { verifyIntegration } from '../providers/vercel';
import type { Services } from '../services';
import { requireIntegration } from './settings';

type Provider = (typeof integrationProviders)[number];

const CHECK_EVERY_MS = 60 * 60_000;
/** The others are about the provider, and go away by themselves. */
const REJECTIONS = [
  'credentials',
  'permissions',
  'privateKey',
  'appId',
  'clientId',
  'clientSecret',
];

const verify: Record<Provider, (services: Services) => Promise<unknown>> = {
  github: async (services) =>
    verifyApp(await requireIntegration(services, 'github'), services.now()),
  vercel: async (services) => verifyIntegration(await requireIntegration(services, 'vercel')),
  telegram: async (services) => readBot((await requireIntegration(services, 'telegram')).token),
};

const paths: Record<IntegrationAlert['provider'], IntegrationAlert['path']> = {
  mail: '/integrations/mail',
  github: '/integrations/github',
  vercel: '/integrations/vercel',
  telegram: '/integrations/telegram/token',
};

export async function checkOldestIntegration(services: Services) {
  const { database, now } = services;
  const time = now();
  const [due] = await database
    .select()
    .from(integrations)
    .where(
      or(
        isNull(integrations.checkedAt),
        lte(integrations.checkedAt, new Date(time.getTime() - CHECK_EVERY_MS)),
      ),
    )
    .orderBy(asc(integrations.checkedAt))
    .limit(1);
  if (!due) return;
  const { provider, encryptedConfiguration } = due;
  let { lostAccessAt } = due;
  try {
    await verify[provider](services);
    lostAccessAt = null;
  } catch (error) {
    if (isRejected(error)) lostAccessAt ??= time;
  }
  const [checked] = await database
    .update(integrations)
    .set({ checkedAt: time, lostAccessAt })
    .where(
      and(
        eq(integrations.provider, provider),
        eq(integrations.encryptedConfiguration, encryptedConfiguration),
      ),
    )
    .returning();
  if (checked?.lostAccessAt && !due.lostAccessAt) await tell(services, provider, time);
}

/** There is no way to try the mail without sending one, so each one that goes out tells. */
export async function noteMailRejected(services: Services, error: unknown) {
  if (!isRejected(error)) return;
  const lostAccessAt = services.now();
  const [lost] = await services.database
    .update(mailSettings)
    .set({ lostAccessAt })
    .where(isNull(mailSettings.lostAccessAt))
    .returning();
  if (!lost) return;
  await tell(services, 'mail', lostAccessAt, lost.provider === 'resend' ? 'Resend' : 'SMTP');
}

export async function noteMailAccepted({ database }: Services) {
  await database
    .update(mailSettings)
    .set({ lostAccessAt: null })
    .where(isNotNull(mailSettings.lostAccessAt));
}

const isRejected = (error: unknown) =>
  error instanceof Problem && REJECTIONS.includes(error.details.reason ?? '');

const tell = (
  services: Services,
  provider: IntegrationAlert['provider'],
  at: Date,
  service?: string,
) =>
  tellAdmins(
    services,
    {
      key: `integration:${provider}:${at.getTime()}`,
      content: {
        kind: 'integration',
        provider,
        ...(service && { service }),
        at: at.toISOString(),
        path: paths[provider],
      },
    },
    queueAlert,
  );
