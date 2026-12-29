import { eq } from 'drizzle-orm';
import { repositoryToken } from '../connections/access';
import { vaults } from '../db/schema';
import type { Recipients } from '../domain/configuration';
import { Problem } from '../http/problem';
import { readRegistry } from '../providers/github-configuration';
import type { Services } from '../services';

export type Vault = typeof vaults.$inferSelect;

/** The private repository of the owner that keeps the configuration. */
export const configurationRepository = (repository: string) =>
  `${repository.split('/')[0]}/nexus-config`;

export const isSame = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();

export async function openRepository(services: Services, userId: string, repository: string) {
  const token = await repositoryToken(services, userId, repository, { contents: 'write' });
  const registry = await readRegistry(token, repository);
  if (!registry?.text) throw new Problem('repositoryNotReady', { reason: 'registry' });
  if (!registry.isPrivate) throw new Problem('repositoryNotReady', { reason: 'public' });
  return { token, registry: { ...registry, text: registry.text } };
}

export async function findVault({ database }: Services, userId: string) {
  const [found] = await database.select().from(vaults).where(eq(vaults.userId, userId));
  return found;
}

/** Whoever can write in the repository could add a key of their own to read what comes next. */
export const isTrusted = (vault: Vault, { recovery, viewer }: Recipients) =>
  recovery === vault.recovery && (viewer ?? null) === vault.viewer;
