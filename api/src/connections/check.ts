import { and, asc, eq, isNull, lte, ne, or } from 'drizzle-orm';
import { connections, users } from '../db/schema';
import { Problem } from '../http/problem';
import { readIntegration, requireIntegration } from '../integrations/settings';
import * as github from '../providers/github';
import * as render from '../providers/render';
import * as vercel from '../providers/vercel';
import type { Services } from '../services';
import { alertAbout } from './alerts';
import { expiryColumns, getConnection, losesAccess, type Provider } from './connections';

type Expiry = Date | null | undefined;

const CHECK_EVERY_MS = 60 * 60_000;

const verify: Record<Provider, (services: Services, userId: string) => Promise<Expiry>> = {
  async github(services, userId) {
    const { credential } = await getConnection(services, userId, 'github');
    const app = await requireIntegration(services, 'github');
    const permissions: github.Permissions = { metadata: 'read' };
    for (const installation of credential.installations) {
      const token = await github
        .installationToken(app, installation, { permissions }, services.now())
        .catch((error) => {
          if (losesAccess(error)) return null;
          throw error;
        });
      if (token) return undefined;
    }
    throw new Problem('providerRejected', { reason: 'permissions' });
  },

  async vercel(services, userId) {
    const { credential } = await getConnection(services, userId, 'vercel');
    const token = await vercel.accessToken(await readIntegration(services, 'vercel'), credential);
    if (credential.method === 'integration') return undefined;
    await vercel.accountName(token, credential.teamId);
    return vercel.tokenExpiry(token);
  },

  async render(services, userId) {
    const { credential } = await getConnection(services, userId, 'render');
    await render.accountName(credential.token);
    return undefined;
  },

  npm: async () => undefined,
};

export async function checkOldestConnection(services: Services) {
  const { database, now } = services;
  const time = now();
  const [due] = await database
    .select({ connection: connections })
    .from(connections)
    .innerJoin(users, and(eq(users.id, connections.userId), eq(users.status, 'active')))
    .where(
      and(
        ne(connections.provider, 'npm'),
        or(
          isNull(connections.checkedAt),
          lte(connections.checkedAt, new Date(time.getTime() - CHECK_EVERY_MS)),
        ),
      ),
    )
    .orderBy(asc(connections.checkedAt), asc(connections.userId), asc(connections.id))
    .limit(1);
  if (!due) return;
  const { userId, id, provider, encryptedCredential, lostAccessAt } = due.connection;

  const changes: Partial<typeof connections.$inferInsert> = { checkedAt: time };
  try {
    const expiry = await verify[provider](services, userId);
    changes.lostAccessAt = null;
    if (expiry !== undefined) Object.assign(changes, expiryColumns(expiry));
  } catch (error) {
    if (losesAccess(error)) changes.lostAccessAt = lostAccessAt ?? time;
  }
  const [checked] = await database
    .update(connections)
    .set(changes)
    .where(
      and(
        eq(connections.userId, userId),
        eq(connections.id, id),
        eq(connections.encryptedCredential, encryptedCredential),
      ),
    )
    .returning();
  if (checked) await alertAbout(services, checked);
}
