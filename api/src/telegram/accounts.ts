import { and, count, eq, gt, isNull } from 'drizzle-orm';
import type { Preferences } from '../alerts/preferences';
import { projects, telegramAccounts, telegramLinks } from '../db/schema';
import { Problem } from '../http/problem';
import { randomToken } from '../security/random';
import type { Services } from '../services';

export type TelegramAccount = typeof telegramAccounts.$inferSelect;
export type LostAccount = TelegramAccount & { lostAccessAt: Date };
export type Chat = { id: string; name: string; fullName: string; username: string | null };

const LINK_SECONDS = 10 * 60;

const defaults: Preferences = {
  proFailure: true,
  preFailure: false,
  approvalPending: true,
  connections: true,
  success: true,
};

export async function findAccount({ database }: Services, userId: string) {
  const [account] = await database
    .select()
    .from(telegramAccounts)
    .where(eq(telegramAccounts.userId, userId));
  return account;
}

export async function findChatOwner({ database }: Services, chatId: string) {
  const [account] = await database
    .select({ userId: telegramAccounts.userId })
    .from(telegramAccounts)
    .where(eq(telegramAccounts.chatId, chatId));
  return account?.userId;
}

export async function countAccounts({ database }: Services) {
  const [row] = await database.select({ total: count() }).from(telegramAccounts);
  return row?.total ?? 0;
}

export async function createLink({ database, hasher, now }: Services, userId: string) {
  const code = randomToken();
  const link = {
    codeHash: await hasher.hash('telegramLink', code),
    expiresAt: new Date(now().getTime() + LINK_SECONDS * 1000),
  };
  await database
    .insert(telegramLinks)
    .values({ userId, ...link })
    .onConflictDoUpdate({ target: telegramLinks.userId, set: link });
  return { code, secondsLeft: LINK_SECONDS };
}

/** Uses the link up and gives back whose it was. */
export async function redeemLink(services: Services, code: string, chat: Chat) {
  const { database, hasher, now } = services;
  const [link] = await database
    .delete(telegramLinks)
    .where(
      and(
        eq(telegramLinks.codeHash, await hasher.hash('telegramLink', code)),
        gt(telegramLinks.expiresAt, now()),
      ),
    )
    .returning();
  if (!link) return undefined;
  const { userId } = link;
  const connected = { chatId: chat.id, name: chat.name, lostAccessAt: null };
  if (await findAccount(services, userId)) {
    await updateAccount(services, userId, connected);
  } else {
    await database
      .insert(telegramAccounts)
      .values({ userId, ...connected, alerts: defaults, createdAt: now() });
    await database
      .update(projects)
      .set({ telegramAlerts: true })
      .where(eq(projects.userId, userId));
  }
  return userId;
}

export async function updateAccount(
  { database }: Services,
  userId: string,
  changes: Partial<Omit<TelegramAccount, 'userId'>>,
) {
  const [account] = await database
    .update(telegramAccounts)
    .set(changes)
    .where(eq(telegramAccounts.userId, userId))
    .returning();
  if (!account) throw new Problem('notFound');
  return account;
}

export async function removeAccount({ database }: Services, userId: string) {
  const [removed] = await database
    .delete(telegramAccounts)
    .where(eq(telegramAccounts.userId, userId))
    .returning();
  if (!removed) throw new Problem('notFound');
  await database.delete(telegramLinks).where(eq(telegramLinks.userId, userId));
}

export async function removeChat({ database }: Services, chatId: string) {
  await database.delete(telegramAccounts).where(eq(telegramAccounts.chatId, chatId));
}

export async function removeEveryAccount({ database }: Services) {
  await database.delete(telegramAccounts);
  await database.delete(telegramLinks);
}

/** Gives back only the accounts that could still be reached. */
export async function markLost(
  { database, now }: Services,
  chatId?: string,
): Promise<LostAccount[]> {
  const lostAccessAt = now();
  const lost = await database
    .update(telegramAccounts)
    .set({ lostAccessAt })
    .where(
      and(
        isNull(telegramAccounts.lostAccessAt),
        chatId === undefined ? undefined : eq(telegramAccounts.chatId, chatId),
      ),
    )
    .returning();
  return lost.map((account) => ({ ...account, lostAccessAt }));
}

export async function markReachable({ database }: Services, chatId: string) {
  await database
    .update(telegramAccounts)
    .set({ lostAccessAt: null })
    .where(eq(telegramAccounts.chatId, chatId));
}

export async function wantsProject({ database }: Services, userId: string, projectId: string) {
  const [project] = await database
    .select({ enabled: projects.telegramAlerts })
    .from(projects)
    .where(and(eq(projects.userId, userId), eq(projects.id, projectId)));
  return project?.enabled ?? false;
}

export async function setProject(
  { database }: Services,
  userId: string,
  projectId: string,
  enabled: boolean,
) {
  const [project] = await database
    .update(projects)
    .set({ telegramAlerts: enabled })
    .where(and(eq(projects.userId, userId), eq(projects.id, projectId)))
    .returning();
  if (!project) throw new Problem('notFound');
}
