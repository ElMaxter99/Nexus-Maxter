import { eq } from 'drizzle-orm';
import type { z } from 'zod';
import { lostTelegram, queueAlert } from '../alerts/outbox';
import { integrations } from '../db/schema';
import {
  type integrationRequests,
  readIntegration,
  requireIntegration,
  storeIntegration,
  verifyIntegration,
} from '../integrations/settings';
import { deleteWebhook, setCommands, setWebhook, type TelegramBot } from '../providers/telegram';
import type { Services } from '../services';
import { markLost, removeEveryAccount } from './accounts';
import { menuOf, readSettings } from './settings';

type BotRequest = z.infer<typeof integrationRequests.telegram>;

export async function saveBot(services: Services, request: BotRequest) {
  const previous = await readIntegration(services, 'telegram');
  const bot = (await verifyIntegration(services, request)) as TelegramBot;
  await setWebhook(bot, `${services.origin}/api/telegram/webhook`);
  await setCommands(bot, menuOf((await readSettings(services)).replies));
  await storeIntegration(services, 'telegram', bot);
  if (!previous || idOf(previous) === idOf(bot)) return;
  await silence(previous);
  for (const account of await markLost(services))
    await queueAlert(services, await lostTelegram(services, account));
}

export async function removeBot(services: Services) {
  const bot = await requireIntegration(services, 'telegram');
  await services.database.delete(integrations).where(eq(integrations.provider, 'telegram'));
  await removeEveryAccount(services);
  await silence(bot);
  return bot;
}

const silence = (bot: TelegramBot) =>
  deleteWebhook(bot).catch((error) => console.error('Telegram webhook not removed', error));

const idOf = ({ token }: TelegramBot) => token.split(':')[0];
