import { eq } from 'drizzle-orm';
import { telegramSettings } from '../db/schema';
import { Problem } from '../http/problem';
import { requireIntegration } from '../integrations/settings';
import { setCommands } from '../providers/telegram';
import type { Services } from '../services';
import { defaultLimits, type Limits } from './limits';
import type { PhraseKind } from './phrases';
import { defaultReplies, type Reply, type StoredText, type TextName, texts } from './texts';

const ID = 'bot';
const MAX_REPLIES = 20;

export async function readSettings({ database }: Services) {
  const [stored] = await database
    .select()
    .from(telegramSettings)
    .where(eq(telegramSettings.id, ID));
  return {
    texts: stored?.texts ?? {},
    replies: stored?.replies ?? defaultReplies,
    limits: stored?.limits ?? defaultLimits,
    phrases: stored?.phrases ?? {},
    photoChosen: stored?.photoChosen ?? false,
  };
}

export type Settings = Awaited<ReturnType<typeof readSettings>>;

export const textOf = (settings: Settings, name: TextName): StoredText => {
  const { text, enabled } = settings.texts[name] ?? texts[name];
  return { text, enabled };
};

export const menuOf = (replies: Reply[]) =>
  replies.map(({ command, description }) => ({ command, description }));

export async function saveText(services: Services, name: TextName, stored: StoredText) {
  const { texts } = await readSettings(services);
  await store(services, { texts: { ...texts, [name]: stored } });
}

export async function savePhrases(services: Services, kind: PhraseKind, chosen: string[]) {
  const { phrases } = await readSettings(services);
  await store(services, { phrases: { ...phrases, [kind]: chosen } });
}

export const savePhotoChosen = (services: Services) => store(services, { photoChosen: true });

export const saveLimits = (services: Services, limits: Limits) => store(services, { limits });

export async function addReply(services: Services, reply: Reply) {
  const { replies } = await readSettings(services);
  if (replies.some(({ command }) => command === reply.command)) throw new Problem('nameTaken');
  if (replies.length >= MAX_REPLIES) throw new Problem('invalidRequest');
  await saveReplies(services, [...replies, reply]);
}

export async function changeReply(services: Services, command: string, reply: Reply) {
  const { replies } = await readSettings(services);
  if (!replies.some((stored) => stored.command === command)) throw new Problem('notFound');
  if (reply.command !== command && replies.some((stored) => stored.command === reply.command)) {
    throw new Problem('nameTaken');
  }
  await saveReplies(
    services,
    replies.map((stored) => (stored.command === command ? reply : stored)),
  );
}

export async function removeReply(services: Services, command: string) {
  const { replies } = await readSettings(services);
  const left = replies.filter((stored) => stored.command !== command);
  if (left.length === replies.length) throw new Problem('notFound');
  await saveReplies(services, left);
}

async function saveReplies(services: Services, replies: Reply[]) {
  const bot = await requireIntegration(services, 'telegram');
  await setCommands(bot, menuOf(replies));
  await store(services, { replies });
}

async function store(
  { database }: Services,
  values: Partial<Omit<typeof telegramSettings.$inferInsert, 'id'>>,
) {
  await database
    .insert(telegramSettings)
    .values({ id: ID, ...values })
    .onConflictDoUpdate({ target: telegramSettings.id, set: values });
}
