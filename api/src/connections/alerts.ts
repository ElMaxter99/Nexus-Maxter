import { sendAlert, skipAlert } from '../alerts/outbox';
import type { Services } from '../services';
import type { Connection, Provider } from './connections';
import { listUses } from './uses';

const DAY_MS = 24 * 60 * 60_000;
const WARN_DAYS = [3, 14];

export async function alertAbout(services: Services, connection: Connection) {
  const { userId, provider, account, expiryKnown, expiresAt, lostAccessAt } = connection;
  const expired = expiresAt !== null && expiresAt <= services.now();
  const alert = expired || !lostAccessAt ? expiryAlert(services, connection) : undefined;
  if (!alert && !lostAccessAt) return;

  const uses = (await listUses(services, userId, provider)).map(({ component }) => component);
  const common = {
    kind: 'connection' as const,
    provider,
    account,
    uses,
    path: `/connections/${provider}/${expiryKnown ? 'token' : 'connect'}` as const,
  };
  if (alert) {
    await sendAlert(services, { userId, key: alert.key, content: { ...common, ...alert.content } });
  } else if (lostAccessAt) {
    const at = lostAccessAt.toISOString();
    await sendAlert(services, {
      userId,
      key: `connection:${provider}:lostAccess:${lostAccessAt.getTime()}`,
      content: { ...common, event: 'lostAccess', at },
    });
  }
}

/** Whoever has just saved the token already knows how long it lasts. */
export async function skipCurrentExpiryAlert(
  services: Services,
  userId: string,
  provider: Provider,
  expiresAt: Date,
) {
  const alert = expiryAlert(services, { provider, expiresAt });
  if (alert?.content.event === 'expiring') await skipAlert(services, userId, alert.key);
}

function expiryAlert(
  { now }: Services,
  { provider, expiresAt }: Pick<Connection, 'provider' | 'expiresAt'>,
) {
  if (!expiresAt) return undefined;
  const key = (moment: string | number) =>
    `connection:${provider}:${expiresAt.getTime()}:${moment}`;
  const at = expiresAt.toISOString();
  const daysLeft = Math.ceil((expiresAt.getTime() - now().getTime()) / DAY_MS);
  if (daysLeft <= 0) return { key: key('expired'), content: { event: 'expired' as const, at } };
  const warning = WARN_DAYS.find((days) => daysLeft <= days);
  if (!warning) return undefined;
  return { key: key(warning), content: { event: 'expiring' as const, daysLeft, at } };
}
