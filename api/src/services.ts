import type { Context } from 'hono';
import type { Database } from './db/database';
import type { SmtpConnect } from './mail/smtp';
import { Hasher } from './security/hashing';
import { SecretCipher } from './security/secret-cipher';

export type Client = { address: string; place: string | null };

export type Services = {
  database: Database;
  hasher: Hasher;
  cipher: SecretCipher;
  connectSmtp: SmtpConnect;
  origin: string;
  now: () => Date;
  clientOf: (context: Context) => Client;
  runInBackground: (context: Context, task: Promise<unknown>) => void;
};

export type Configuration = { credentialsKey: string; accessKey: string; origin: string };

export async function createServices(
  { credentialsKey, accessKey, origin }: Configuration,
  platform: Pick<Services, 'database' | 'connectSmtp' | 'clientOf' | 'runInBackground'>,
): Promise<Services> {
  return {
    ...platform,
    cipher: await SecretCipher.fromBase64Key(credentialsKey),
    hasher: await Hasher.fromBase64Key(accessKey),
    origin: new URL(origin).origin,
    now: () => new Date(),
  };
}
