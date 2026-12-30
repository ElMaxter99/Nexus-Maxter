import { z } from 'zod';
import { Problem } from '../http/problem';
import { call, rejection } from './request';

export type TelegramBot = { token: string; username: string; webhookSecret: string };

type Button = { text: string; url: string };

const envelope = z.object({
  ok: z.boolean(),
  result: z.unknown().optional(),
  description: z.string().optional(),
  parameters: z.object({ retry_after: z.number().optional() }).optional(),
});
const profile = z.object({
  id: z.number(),
  username: z.string(),
  first_name: z.string().default(''),
  can_join_groups: z.boolean().default(false),
});
const photos = z.object({
  photos: z.array(z.array(z.object({ file_id: z.string(), width: z.number() }))),
});

const PHOTO_WIDTH = 320;

export type BotProfile = {
  name: string;
  shortDescription: string;
  description: string;
  joinsGroups: boolean;
};

const readMe = async (token: string) => profile.parse(await request(token, 'getMe'));

export async function readBot(token: string) {
  const { username } = await readMe(token);
  return { token, username };
}

export async function readName({ token }: TelegramBot) {
  return (await readMe(token)).first_name;
}

export async function readProfile({ token }: TelegramBot): Promise<BotProfile> {
  const [me, short, long] = await Promise.all([
    readMe(token),
    request(token, 'getMyShortDescription'),
    request(token, 'getMyDescription'),
  ]);
  return {
    name: me.first_name,
    shortDescription: z.object({ short_description: z.string() }).parse(short).short_description,
    description: z.object({ description: z.string() }).parse(long).description,
    joinsGroups: me.can_join_groups,
  };
}

/** Telegram limits how often each of these changes, so only what is new is sent. */
export async function writeProfile(
  { token }: TelegramBot,
  before: BotProfile,
  { name, shortDescription, description, joinsGroups }: BotProfile,
) {
  if (name !== before.name) await request(token, 'setMyName', { name });
  if (shortDescription !== before.shortDescription) {
    await request(token, 'setMyShortDescription', { short_description: shortDescription });
  }
  if (description !== before.description) {
    await request(token, 'setMyDescription', { description });
  }
  if (joinsGroups !== before.joinsGroups) {
    await request(token, 'setMySettings', { can_join_groups: joinsGroups });
  }
}

async function photoSizes(token: string) {
  const { id } = await readMe(token);
  const answer = await request(token, 'getUserProfilePhotos', { user_id: id, limit: 1 });
  return photos.parse(answer).photos[0] ?? [];
}

export const hasPhoto = async ({ token }: TelegramBot) => (await photoSizes(token)).length > 0;

export async function readPhoto({ token }: TelegramBot) {
  const sizes = await photoSizes(token);
  const photo = sizes.find(({ width }) => width >= PHOTO_WIDTH) ?? sizes.at(-1);
  if (!photo) return undefined;
  const { file_path: path } = z
    .object({ file_path: z.string() })
    .parse(await request(token, 'getFile', { file_id: photo.file_id }));
  const file = await call(`https://api.telegram.org/file/bot${token}/${path}`);
  if (!file.ok) throw rejection(file);
  return file.arrayBuffer();
}

export function writePhoto({ token }: TelegramBot, jpeg: Uint8Array<ArrayBuffer>) {
  const form = new FormData();
  form.set('photo', JSON.stringify({ type: 'static', photo: 'attach://file' }));
  form.set('file', new Blob([jpeg], { type: 'image/jpeg' }), 'photo.jpg');
  return send(token, 'setMyProfilePhoto', { body: form }, 'photo');
}

export const removePhoto = ({ token }: TelegramBot) => request(token, 'removeMyProfilePhoto');

export const setCommands = (
  { token }: TelegramBot,
  commands: { command: string; description: string }[],
) => request(token, 'setMyCommands', { commands });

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

const request = (token: string, method: string, body: object = {}) =>
  send(token, method, {
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

/** `refused` is the reason when Telegram answers but does not take what it was sent. */
async function send(token: string, method: string, init: RequestInit, refused = 'unreachable') {
  const response = await call(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    ...init,
  });
  const answer = envelope.safeParse(await response.json().catch(() => undefined));
  if (answer.data?.ok) return answer.data.result;
  throw new Problem('providerRejected', {
    reason: reasonOf(response.status, answer.data?.description, refused),
    ...(answer.data?.parameters?.retry_after && {
      retryAfterSeconds: answer.data.parameters.retry_after,
    }),
  });
}

function reasonOf(status: number, description = '', refused: string) {
  if (status === 401 || status === 404) return 'credentials';
  if (status === 403 || description.includes('chat not found')) return 'permissions';
  if (status === 429) return 'quota';
  return status === 400 ? refused : 'unreachable';
}
