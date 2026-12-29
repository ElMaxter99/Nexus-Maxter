import { z } from 'zod';
import { recordMail } from '../audit/mails';
import { type MailReason, type mailKinds, mailReasons, mailSettings } from '../db/schema';
import { Problem } from '../http/problem';
import { noteMailAccepted, noteMailRejected } from '../integrations/health';
import type { Services } from '../services';
import type { AlertContent, Message } from './messages';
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

export type AlertMail = { key: string; content: AlertContent; willRetry: boolean };
export type Delivery = {
  userId: string;
  to: string;
  kind: (typeof mailKinds)[number];
  alert?: AlertMail;
};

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
    lostAccessAt: null,
  };
  await services.database
    .insert(mailSettings)
    .values({ id: 'current', ...values })
    .onConflictDoUpdate({ target: mailSettings.id, set: values });
}

export async function sendMail(
  services: Services,
  delivery: Delivery,
  createMessage: () => Promise<Message>,
) {
  const settings = await readMailSettings(services);
  if (!settings && !delivery.alert) throw new Problem('mailNotConfigured');
  try {
    await deliver(services, settings, delivery, await createMessage());
  } catch (error) {
    await noteMailRejected(services, error).catch(console.error);
    throw error;
  }
  await noteMailAccepted(services).catch(console.error);
}

export async function sendTest(
  services: Services,
  request: MailRequest,
  delivery: Pick<Delivery, 'userId' | 'to'>,
  message: Message,
) {
  const settings = await withStoredSecret(services, request);
  await deliver(services, settings, { ...delivery, kind: 'test' }, message);
}

async function deliver(
  services: Services,
  settings: MailSettings | undefined,
  delivery: Delivery,
  message: Message,
) {
  const record = (reason: MailReason | null) =>
    recordMail(services, delivery, { message, settings, reason }).catch((error) =>
      console.error('Mail not recorded', error),
    );
  try {
    if (!settings) throw new Problem('mailNotConfigured');
    await sendWith(services, settings, delivery.to, message);
  } catch (error) {
    await record(reasonOf(error));
    throw error;
  }
  await record(null);
}

function reasonOf(error: unknown): MailReason {
  if (!(error instanceof Problem)) return 'unexpected';
  if (error.code === 'mailNotConfigured') return 'notConfigured';
  return mailReasons.find((reason) => reason === error.details.reason) ?? 'unexpected';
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
