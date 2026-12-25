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

const MAX_UPDATE_BYTES = 256_000;

const chat = z
  .object({
    id: z.number(),
    type: z.string(),
    username: z.string().optional(),
    first_name: z.string().optional(),
  })
  .transform(({ id, type, username, first_name }) => ({
    id: String(id),
    isPrivate: type === 'private',
    name: username ? `@${username}` : (first_name ?? 'Telegram'),
  }));
const update = z.object({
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

    const { message, my_chat_member: member } = await readBody(context, update);
    if (member?.chat.isPrivate) {
      await followMember(services, member.chat.id, member.new_chat_member.status);
    }
    const [command, code] = message?.text?.split(' ') ?? [];
    if (!message?.chat.isPrivate || command !== '/start') return context.json({});
    return context.json({
      method: 'sendMessage',
      chat_id: message.chat.id,
      text: await start(services, message.chat, code),
    });
  });

  return routes;
}

async function followMember(services: Services, chatId: string, status: string) {
  if (status !== 'kicked') return markReachable(services, chatId);
  for (const account of await markLost(services, chatId)) {
    await sendAlert(services, lostTelegram(account));
  }
}

async function start(services: Services, chat: Chat, code: string | undefined) {
  const userId = code
    ? await redeemLink(services, code, chat)
    : await findChatOwner(services, chat.id);
  if (!userId) return 'El enlace ha caducado';
  const { username } = await getUser(services, userId);
  return `Conectado a la cuenta ${username}`;
}
