import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { integrationProviders, integrations } from '../db/schema';
import { Problem } from '../http/problem';
import { type GitHubApp, verifyApp } from '../providers/github';
import { readBot, type TelegramBot } from '../providers/telegram';
import { type VercelIntegration, verifyIntegration as verifyVercel } from '../providers/vercel';
import { randomToken } from '../security/random';
import type { Services } from '../services';
import { countAccounts } from '../telegram/accounts';

type Configurations = { github: GitHubApp; vercel: VercelIntegration; telegram: TelegramBot };
type Provider = keyof Configurations;

const identifier = z.string().trim().min(1).max(100);
const secret = z.string().trim().min(1).max(10_000).optional();

const github = z.object({
  provider: z.literal('github').default('github'),
  appId: z
    .string()
    .trim()
    .regex(/^\d{1,20}$/),
  clientId: identifier,
  clientSecret: secret,
  privateKey: secret,
  webhookSecret: secret,
});

const vercel = z.object({
  provider: z.literal('vercel').default('vercel'),
  slug: z
    .string()
    .trim()
    .regex(/^[a-z0-9-]{1,32}$/),
  clientId: identifier,
  clientSecret: secret,
});

const telegram = z.object({
  provider: z.literal('telegram').default('telegram'),
  token: z
    .string()
    .trim()
    .regex(/^\d{5,20}:[\w-]{20,100}$/)
    .optional(),
});

export const integrationRequests = { github, vercel, telegram };

type IntegrationRequest = z.infer<(typeof integrationRequests)[Provider]>;

export async function readIntegration<Name extends Provider>(
  { database, cipher }: Services,
  provider: Name,
): Promise<Configurations[Name] | undefined> {
  const [row] = await database
    .select()
    .from(integrations)
    .where(eq(integrations.provider, provider));
  const stored = row && (await cipher.open(row.encryptedConfiguration, contextOf(provider)));
  return stored && JSON.parse(stored);
}

export async function requireIntegration<Name extends Provider>(services: Services, name: Name) {
  const configuration = await readIntegration(services, name);
  if (!configuration) throw new Problem('integrationNotConfigured');
  return configuration;
}

export async function listIntegrations({ database }: Services) {
  const rows = await database.select({ provider: integrations.provider }).from(integrations);
  return integrationProviders.map((provider) => ({
    provider,
    configured: rows.some((row) => row.provider === provider),
  }));
}

export async function publicIntegration(services: Services, provider: Provider) {
  if (provider === 'github') {
    const app = await readIntegration(services, provider);
    return app ? { appId: app.appId, clientId: app.clientId } : null;
  }
  if (provider === 'telegram') {
    const bot = await readIntegration(services, provider);
    return bot ? { username: bot.username, accounts: await countAccounts(services) } : null;
  }
  const integration = await readIntegration(services, provider);
  return integration ? { slug: integration.slug, clientId: integration.clientId } : null;
}

export async function verifyIntegration(services: Services, request: IntegrationRequest) {
  if (request.provider === 'github') {
    const app = await completeGitHub(services, request);
    return { ...app, slug: await verifyApp(app, services.now()) };
  }
  if (request.provider === 'telegram') {
    const stored = await readIntegration(services, 'telegram');
    const token = required(request.token, stored?.token ?? false);
    return { ...(await readBot(token)), webhookSecret: randomToken() };
  }
  const integration = await completeVercel(services, request);
  await verifyVercel(integration);
  return integration;
}

export async function saveIntegration(services: Services, request: IntegrationRequest) {
  const configuration = await verifyIntegration(services, request);
  await storeIntegration(services, request.provider, configuration);
}

export async function storeIntegration(
  services: Services,
  provider: Provider,
  configuration: Configurations[Provider],
) {
  const values = {
    encryptedConfiguration: await services.cipher.encrypt(
      JSON.stringify(configuration),
      contextOf(provider),
    ),
    updatedAt: services.now(),
    checkedAt: null,
    lostAccessAt: null,
  };
  await services.database
    .insert(integrations)
    .values({ provider, ...values })
    .onConflictDoUpdate({ target: integrations.provider, set: values });
}

async function completeGitHub(services: Services, request: z.infer<typeof github>) {
  const stored = await readIntegration(services, 'github');
  const same = stored?.appId === request.appId && stored.clientId === request.clientId;
  const { appId, clientId } = request;
  return {
    appId,
    clientId,
    clientSecret: required(request.clientSecret, same && stored.clientSecret),
    privateKey: required(request.privateKey, same && stored.privateKey),
    webhookSecret: required(request.webhookSecret, same && stored.webhookSecret),
  };
}

async function completeVercel(
  services: Services,
  { slug, clientId, clientSecret }: z.infer<typeof vercel>,
) {
  const stored = await readIntegration(services, 'vercel');
  const same = stored?.clientId === clientId;
  return { slug, clientId, clientSecret: required(clientSecret, same && stored.clientSecret) };
}

function required(value: string | undefined, stored: string | false): string {
  const secret = value ?? stored;
  if (!secret) throw new Problem('invalidRequest');
  return secret;
}

const contextOf = (provider: Provider) => ({ use: `${provider}Integration` }) as const;
