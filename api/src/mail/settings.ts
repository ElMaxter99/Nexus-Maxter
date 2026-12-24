import { z } from 'zod';
import { mailSettings } from '../db/schema';
import { Problem } from '../http/problem';
import type { Services } from '../services';
import type { Message } from './messages';
import { sendByResend } from './resend';
import { sendBySmtp } from './smtp';

const secret = z.string().min(1).max(500).optional();
const sender = z.email();

export const mailRequest = z.discriminatedUnion('provider', [
  z.object({ provider: z.literal('resend'), sender, token: secret }),
  z.object({
    provider: z.literal('smtp'),
    sender,
    host: z.hostname(),
    port: z.int().min(1).max(65_535),
    encryption: z.enum(['starttls', 'tls']),
    username: z.string().min(1).max(320),
    password: secret,
  }),
]);

type MailRequest = z.infer<typeof mailRequest>;
type MailSettings = MailRequest &
  ({ provider: 'resend'; token: string } | { provider: 'smtp'; password: string });

const context = { use: 'mail' } as const;

export async function readMailSettings({
  database,
  cipher,
}: Services): Promise<MailSettings | undefined> {
  const [row] = await database.select().from(mailSettings);
  const stored = row && (await cipher.open(row.encryptedConfiguration, context));
  return stored && JSON.parse(stored);
}

export async function publicMailSettings(services: Services) {
  const settings = await readMailSettings(services);
  if (!settings) return null;
  if (settings.provider === 'resend')
    return { provider: settings.provider, sender: settings.sender };
  const { password: _, ...visible } = settings;
  return visible;
}

export async function saveMailSettings(services: Services, request: MailRequest) {
  const settings = await withStoredSecret(services, request);
  const values = {
    provider: settings.provider,
    sender: settings.sender,
    encryptedConfiguration: await services.cipher.encrypt(JSON.stringify(settings), context),
    updatedAt: services.now(),
  };
  await services.database
    .insert(mailSettings)
    .values({ id: 'current', ...values })
    .onConflictDoUpdate({ target: mailSettings.id, set: values });
}

export async function sendMail(
  services: Services,
  to: string,
  createMessage: () => Promise<Message>,
) {
  const settings = await readMailSettings(services);
  if (!settings) throw new Problem('mailNotConfigured');
  await sendWith(services, settings, to, await createMessage());
}

export async function sendTest(
  services: Services,
  request: MailRequest,
  to: string,
  message: Message,
) {
  await sendWith(services, await withStoredSecret(services, request), to, message);
}

async function sendWith(services: Services, settings: MailSettings, to: string, message: Message) {
  if (settings.provider === 'resend') {
    await sendByResend(settings.token, settings.sender, to, message);
  } else {
    await sendBySmtp(services.connectSmtp, settings, settings.sender, to, message);
  }
}

async function withStoredSecret(services: Services, request: MailRequest): Promise<MailSettings> {
  if (request.provider === 'resend') {
    if (request.token) return { ...request, token: request.token };
    const stored = await readMailSettings(services);
    if (stored?.provider === 'resend') return { ...request, token: stored.token };
  } else {
    if (request.password) return { ...request, password: request.password };
    const stored = await readMailSettings(services);
    const sameAccount =
      stored?.provider === 'smtp' &&
      stored.host === request.host &&
      stored.username === request.username;
    if (sameAccount) return { ...request, password: stored.password };
  }
  throw new Problem('invalidRequest');
}
