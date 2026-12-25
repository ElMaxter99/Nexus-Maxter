import { and, asc, eq } from 'drizzle-orm';
import {
  components,
  connections,
  projects,
  providers as providerNames,
  type providers,
} from '../db/schema';
import { Problem } from '../http/problem';
import { listIntegrations, readIntegration, requireIntegration } from '../integrations/settings';
import * as github from '../providers/github';
import { listPackages } from '../providers/npm';
import * as render from '../providers/render';
import * as vercel from '../providers/vercel';
import type { Services } from '../services';

export type Provider = (typeof providers)[number];
export type Connection = typeof connections.$inferSelect;

type Credentials = {
  github: { installations: github.Installation[] };
  vercel: vercel.VercelCredential;
  render: { token: string };
  npm: Record<string, never>;
};

const VERCEL_TOKENS = 'https://vercel.com/account/settings/tokens';

export async function listConnections(services: Services, userId: string) {
  const [rows, integrations] = await Promise.all([
    services.database.select().from(connections).where(eq(connections.userId, userId)),
    listIntegrations(services),
  ]);
  return Promise.all(
    providerNames.map(async (provider) => {
      const row = rows.find((candidate) => candidate.provider === provider);
      const integration = integrations.find((candidate) => candidate.provider === provider);
      const credential =
        row && provider === 'github' ? await decrypt(services, row, 'github') : undefined;
      return {
        provider,
        account: row?.account ?? null,
        ...(credential && { accounts: credential.installations.length }),
        ...(integration && { integrationConfigured: integration.configured }),
        ...(row && describeExpiry(row)),
        ...(row?.lostAccessAt && { lostAccess: true }),
      };
    }),
  );
}

export async function describeConnection(services: Services, userId: string, provider: Provider) {
  const connection = await requireConnection(services, userId, provider);
  const [inUse, details] = await Promise.all([
    listUses(services, userId, provider),
    describe[provider](services, userId).catch(lostAccess),
  ]);
  return {
    provider,
    account: connection.account,
    inUse,
    ...describeExpiry(connection),
    ...details,
  };
}

export const describeExpiry = ({
  expiryKnown,
  expiresAt,
}: Pick<Connection, 'expiryKnown' | 'expiresAt'>) =>
  expiryKnown ? { expiresAt: expiresAt?.toISOString() ?? null } : {};

export function losesAccess(error: unknown) {
  const { reason } = error instanceof Problem ? error.details : {};
  return reason === 'credentials' || reason === 'permissions';
}

function lostAccess(error: unknown) {
  if (losesAccess(error)) return { lostAccess: true };
  throw error;
}

const describe: Record<Provider, (services: Services, userId: string) => Promise<object>> = {
  async github(services, userId) {
    const { credential } = await getConnection(services, userId, 'github');
    const app = await requireIntegration(services, 'github');
    const accounts = await Promise.all(
      credential.installations.map(async (installation) => ({
        name: installation.account,
        kind: installation.kind,
        repositories: await github.countRepositories(app, installation, services.now()),
      })),
    );
    const reachable = accounts.filter(({ repositories }) => repositories !== null);
    if (reachable.length === 0) throw new Problem('providerRejected', { reason: 'permissions' });
    return {
      accounts: reachable,
      manageUrl: github.installationUrl(app),
    };
  },

  async vercel(services, userId) {
    const { credential } = await getConnection(services, userId, 'vercel');
    const token = await vercel.accessToken(await readIntegration(services, 'vercel'), credential);
    return {
      projects: (await vercel.listProjects(token, credential.teamId)).length,
      manageUrl:
        credential.method === 'token'
          ? VERCEL_TOKENS
          : `https://vercel.com/dashboard/integrations/${credential.installationId}`,
    };
  },

  async render(services, userId) {
    const { credential } = await getConnection(services, userId, 'render');
    return { services: (await render.listServices(credential.token)).length };
  },

  async npm(services, userId) {
    const { account } = await getConnection(services, userId, 'npm');
    return { libraries: (await listPackages(account)).length };
  },
};

export async function saveConnection<Name extends Provider>(
  services: Services,
  userId: string,
  provider: Name,
  account: string,
  credential: Credentials[Name],
  expiry?: Date | null,
) {
  const { database, cipher, now } = services;
  const current = await findConnection(services, userId, provider);
  const changesAccount = current && current.account !== account;
  if (changesAccount && (await listUses(services, userId, provider)).length > 0) {
    throw new Problem('connectionInUse');
  }
  const encryptedCredential = await cipher.encrypt(JSON.stringify(credential), {
    userId,
    connectionId: provider,
  });
  const saved = {
    account,
    encryptedCredential,
    ...expiryColumns(expiry),
    checkedAt: now(),
    lostAccessAt: null,
  };
  await database
    .insert(connections)
    .values({ userId, id: provider, provider, createdAt: now(), ...saved })
    .onConflictDoUpdate({
      target: [connections.userId, connections.id],
      set: saved,
    });
}

export const expiryColumns = (expiry: Date | null | undefined) => ({
  expiryKnown: expiry !== undefined,
  expiresAt: expiry ?? null,
});

export async function removeConnection(services: Services, userId: string, provider: Provider) {
  const connection = await requireConnection(services, userId, provider);
  const uninstall = provider === 'vercel' ? await vercelInstallation(services, connection) : null;
  if ((await listUses(services, userId, provider)).length > 0) {
    throw new Problem('connectionInUse');
  }
  await services.database
    .delete(connections)
    .where(and(eq(connections.userId, userId), eq(connections.id, provider)));
  await uninstall?.().catch(() => {});
}

async function vercelInstallation(services: Services, connection: Connection) {
  const credential = await decrypt(services, connection, 'vercel');
  if (!credential || credential.method === 'token') return null;
  return async () => {
    const token = await vercel.accessToken(await readIntegration(services, 'vercel'), credential);
    await vercel.uninstall(token, credential.installationId, credential.teamId);
  };
}

export async function connectNpm(services: Services, userId: string, account: string) {
  await listPackages(account);
  await saveConnection(services, userId, 'npm', account, {});
}

export async function getConnection<Name extends Provider>(
  services: Services,
  userId: string,
  provider: Name,
) {
  const connection = await requireConnection(services, userId, provider);
  const credential = await decrypt(services, connection, provider);
  if (!credential) throw new Problem('providerRejected', { reason: 'credentials' });
  return { account: connection.account, credential };
}

async function requireConnection(services: Services, userId: string, provider: Provider) {
  const connection = await findConnection(services, userId, provider);
  if (!connection) throw new Problem('notFound');
  return connection;
}

async function findConnection({ database }: Services, userId: string, provider: Provider) {
  const [row] = await database
    .select()
    .from(connections)
    .where(and(eq(connections.userId, userId), eq(connections.id, provider)));
  return row;
}

async function decrypt<Name extends Provider>(
  { cipher }: Services,
  row: Connection,
  _provider: Name,
): Promise<Credentials[Name] | undefined> {
  const context = { userId: row.userId, connectionId: row.id };
  const stored = await cipher.open(row.encryptedCredential, context);
  return stored && JSON.parse(stored);
}

export function listUses({ database }: Services, userId: string, provider: Provider) {
  return database
    .select({ component: components.name, project: projects.name })
    .from(components)
    .innerJoin(
      projects,
      and(eq(projects.userId, components.userId), eq(projects.id, components.projectId)),
    )
    .where(and(eq(components.userId, userId), eq(components.connectionId, provider)))
    .orderBy(asc(projects.name), asc(components.name));
}
