import { z } from 'zod';
import { Problem } from '../http/problem';
import { call } from './request';

export type TelegramBot = { token: string; username: string; webhookSecret: string };

type Button = { text: string; url: string };

const envelope = z.object({
  ok: z.boolean(),
  result: z.unknown(),
  description: z.string().optional(),
});
const profile = z.object({ username: z.string() });

export async function readBot(token: string) {
  const { username } = profile.parse(await request(token, 'getMe'));
  return { token, username };
}

export const setWebhook = ({ token, webhookSecret }: TelegramBot, url: string) =>
  request(token, 'setWebhook', {
    url,
    secret_token: webhookSecret,
    allowed_updates: ['message', 'my_chat_member'],
  });

export const deleteWebhook = ({ token }: TelegramBot) => request(token, 'deleteWebhook');

/** Rejected with reason `permissions` when the bot can no longer write to the chat. */
export const sendMessage = (
  { token }: TelegramBot,
  chatId: string,
  html: string,
  button?: Button,
) =>
  request(token, 'sendMessage', {
    chat_id: chatId,
    text: html,
    parse_mode: 'HTML',
    ...(button && { reply_markup: { inline_keyboard: [[button]] } }),
  });

async function request(token: string, method: string, body: object = {}) {
  const response = await call(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const answer = envelope.safeParse(await response.json().catch(() => undefined));
  if (answer.data?.ok) return answer.data.result;
  throw new Problem('providerRejected', {
    reason: reasonOf(response.status, answer.data?.description),
  });
}

function reasonOf(status: number, description = '') {
  if (status === 401 || status === 404) return 'credentials';
  if (status === 403 || description.includes('chat not found')) return 'permissions';
  return status === 429 ? 'quota' : 'unreachable';
}
