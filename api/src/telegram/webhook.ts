import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { getUser } from '../admin/users';
import { lostTelegram, sendAlert } from '../alerts/outbox';
import { Problem } from '../http/problem';
import { readBody } from '../http/request';
import { readIntegration } from '../integrations/settings';
import { sameHash } from '../security/hashing';
import type { Services } from '../services';
import { type Chat, findChatOwner, markLost, markReachable, redeemLink } from './accounts';
import { greet, penalize, say } from './moderation';
import { countMessage, standingOf } from './people';
import { readSettings } from './settings';
import { fill } from './texts';

const MAX_UPDATE_BYTES = 256_000;

const chat = z
  .object({
    id: z.number(),
    type: z.string(),
    username: z.string().optional(),
    first_name: z.string().optional(),
    last_name: z.string().optional(),
  })
  .transform(({ id, type, username, first_name, last_name }) => ({
    id: String(id),
    isPrivate: type === 'private',
    name: username ? `@${username}` : (first_name ?? 'Telegram'),
    fullName: [first_name, last_name].filter(Boolean).join(' ') || username || 'Telegram',
    username: username ?? null,
  }));
const update = z.object({
  update_id: z.number().optional(),
  message: z.object({ chat, text: z.string().optional() }).optional(),
  my_chat_member: z.object({ chat, new_chat_member: z.object({ status: z.string() }) }).optional(),
});

/** Telegram takes the body of the answer as a message to send. */
export function telegramWebhook(services: Services) {
  const routes = new Hono();

  routes.post('/', bodyLimit({ maxSize: MAX_UPDATE_BYTES }), async (context) => {
    const bot = await readIntegration(services, 'telegram');
    const secret = context.req.header('x-telegram-bot-api-secret-token') ?? '';
    if (!bot || !sameHash(secret, bot.webhookSecret)) throw new Problem('forbidden');

    const {
      update_id: updateId = null,
      message,
      my_chat_member: member,
    } = await readBody(context, update);
    if (member?.chat.isPrivate) {
      await followMember(services, member.chat.id, member.new_chat_member.status);
    }
    if (!message?.chat.isPrivate) return context.json({});
    const counted = await countMessage(services, message.chat, updateId);
    const text = await answer(services, message, counted, bot.username);
    if (!text) return context.json({});
    return context.json({ method: 'sendMessage', chat_id: message.chat.id, text });
  });

  return routes;
}

async function followMember(services: Services, chatId: string, status: string) {
  if (status !== 'kicked') return markReachable(services, chatId);
  for (const account of await markLost(services, chatId)) {
    await sendAlert(services, await lostTelegram(services, account));
  }
}

async function answer(
  services: Services,
  { chat, text = '' }: { chat: Chat; text?: string | undefined },
  { person, repeated }: Awaited<ReturnType<typeof countMessage>>,
  bot: string,
) {
  const settings = await readSettings(services);
  const { limits, replies } = settings;
  if (standingOf(person, limits, services.now()).status !== 'open') return undefined;
  if (limits.automatic && person.messagesInMinute > limits.messagesPerMinute) {
    const isFirst = person.messagesInMinute === limits.messagesPerMinute + 1;
    return isFirst && !repeated ? penalize(services, person, settings) : undefined;
  }

  const [first = '', code] = text.trim().split(/\s+/);
  const [command] = first.toLowerCase().split('@');
  const speaker = { name: chat.fullName, username: chat.username };
  const userId =
    command === '/start' && code
      ? await redeemLink(services, code, chat)
      : await findChatOwner(services, chat.id);
  if (!userId && limits.onlyConnected) return undefined;
  if (command === '/start') {
    if (!userId) return say(settings, code ? 'expired' : 'welcome', speaker, { bot: `@${bot}` });
    const { username } = await getUser(services, userId);
    return say(settings, 'connected', speaker, { cuenta: username, bot: `@${bot}` });
  }
  const reply = replies.find((stored) => `/${stored.command}` === command);
  if (!reply) return say(settings, 'other', speaker, { bot: `@${bot}` });
  return fill(reply.text, { ...greet(chat.fullName, chat.username), bot: `@${bot}` });
}
