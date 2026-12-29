import { and, asc, eq } from 'drizzle-orm';
import { connections } from '../db/schema';
import { Problem } from '../http/problem';
import { listPackages } from '../providers/npm';
import type { Services } from '../services';
import { describeNpmKey } from './npm-keys';
import { listUses } from './uses';

type Account = { id: string; name: string };
type AccountPackages = Account & { packages: string[] | null };

export async function listNpmAccounts({ database }: Services, userId: string): Promise<Account[]> {
  return database
    .select({ id: connections.id, name: connections.account })
    .from(connections)
    .where(and(eq(connections.userId, userId), eq(connections.provider, 'npm')))
    .orderBy(asc(connections.createdAt), asc(connections.account));
}

async function requireNpmAccounts(services: Services, userId: string) {
  const accounts = await listNpmAccounts(services, userId);
  if (accounts.length === 0) throw new Problem('notFound');
  return accounts;
}

export async function addNpmAccount(services: Services, userId: string, account: string) {
  const present = await listNpmAccounts(services, userId);
  if (present.some(({ name }) => name === account)) throw new Problem('nameTaken');
  await listPackages(account);
  await saveNpmAccount(services, userId, account);
}

export async function saveNpmAccount(services: Services, userId: string, account: string) {
  const { database, cipher, now } = services;
  const id = `npm:${account}`;
  const encryptedCredential = await cipher.encrypt('{}', { userId, connectionId: id });
  const time = now();
  const added = await database
    .insert(connections)
    .values({
      userId,
      id,
      provider: 'npm',
      account,
      encryptedCredential,
      createdAt: time,
      checkedAt: time,
    })
    .onConflictDoNothing()
    .returning({ id: connections.id });
  if (added.length === 0) throw new Problem('nameTaken');
}

/** A package that several accounts can publish belongs to the one its scope names. */
export async function listNpmPackages(
  services: Services,
  userId: string,
): Promise<AccountPackages[]> {
  const accounts = await requireNpmAccounts(services, userId);
  const answers = await Promise.allSettled(accounts.map(({ name }) => readPackages(name)));
  const [failed] = answers.filter((answer) => answer.status === 'rejected');
  if (failed && answers.every(({ status }) => status === 'rejected')) throw failed.reason;

  const found = answers.map((answer) => (answer.status === 'fulfilled' ? answer.value : null));
  const ownerOf = (name: string) => {
    const scoped = accounts.findIndex((account) => name.startsWith(`@${account.name}/`));
    if (found[scoped]?.includes(name)) return scoped;
    return found.findIndex((packages) => packages?.includes(name));
  };
  return accounts.map((account, index) => ({
    ...account,
    packages: found[index]?.filter((name) => ownerOf(name) === index) ?? null,
  }));
}

export const scopeOf = (name: string) => /^@([^/]+)\/[\w.~-]+$/.exec(name)?.[1] ?? '';

/** Those of the connected accounts that answer, and those where they already publish. */
export function knownScopes(accounts: AccountPackages[]) {
  const silent = accounts.filter(({ packages }) => !packages).map(({ name }) => name);
  const scopes = accounts.flatMap(({ name, packages }) =>
    packages ? [name, ...packages.map(scopeOf)] : [],
  );
  return new Set(scopes.filter((scope) => scope && !silent.includes(scope)));
}

/** A new package needs the account of its scope, which keeps the key that publishes it. */
export async function connectScope(services: Services, userId: string, packageName: string) {
  const scope = scopeOf(packageName);
  const accounts = await listNpmPackages(services, userId);
  if (accounts.some(({ name }) => name === scope) || !knownScopes(accounts).has(scope)) return;
  await saveNpmAccount(services, userId, scope).catch((error) => {
    if (!(error instanceof Problem && error.code === 'nameTaken')) throw error;
  });
}

async function readPackages(account: string) {
  try {
    return await listPackages(account);
  } catch (error) {
    if (error instanceof Problem && error.code === 'notFound') return [];
    throw error;
  }
}

export async function describeNpm(services: Services, userId: string) {
  const accounts = await listNpmPackages(services, userId);
  const npmAccounts = await Promise.all(
    accounts.map(async ({ id, name, packages }) => {
      const [inUse, key] = await Promise.all([
        listUses(services, userId, id),
        describeNpmKey(services, userId, id),
      ]);
      return { name, libraries: packages?.length ?? null, inUse, key };
    }),
  );
  return {
    libraries: npmAccounts.reduce((total, { libraries }) => total + (libraries ?? 0), 0),
    npmAccounts,
  };
}

/** Packages under the scope of a connected account need no question to npm. */
export async function findPackageOwners(services: Services, userId: string, names: string[]) {
  const accounts = await requireNpmAccounts(services, userId);
  const scopedOwner = (name: string) =>
    accounts.find((account) => {
      const scope = `@${account.name}/`;
      return name.startsWith(scope) && /^[\w.~-]+$/.test(name.slice(scope.length));
    });
  const listed = names.every(scopedOwner) ? [] : await listNpmPackages(services, userId);
  return names.map((name) => {
    const owner = scopedOwner(name) ?? listed.find(({ packages }) => packages?.includes(name));
    if (owner) return { name, owner };
    if (listed.every(({ packages }) => packages)) throw new Problem('invalidRequest');
    throw new Problem('providerRejected', { reason: 'unreachable' });
  });
}

export async function removeNpmAccounts(services: Services, userId: string, account?: string) {
  const accounts = await requireNpmAccounts(services, userId);
  const removed = accounts.filter(({ name }) => account === undefined || name === account);
  if (removed.length === 0) throw new Problem('notFound');
  for (const { id } of removed) {
    if ((await listUses(services, userId, id)).length > 0) throw new Problem('connectionInUse');
  }
  for (const { id } of removed) {
    await services.database
      .delete(connections)
      .where(and(eq(connections.userId, userId), eq(connections.id, id)));
  }
}
