import type { Context } from 'hono';
import { version } from '../../package.json';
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
  /** The version that is running and the repository that deploys it. */
  release: { version: string; repository: string | null };
  now: () => Date;
  clientOf: (context: Context) => Client;
  runInBackground: (context: Context, task: Promise<unknown>) => void;
};

export type Configuration = {
  credentialsKey: string;
  accessKey: string;
  origin: string;
  repository?: string | undefined;
};

export async function createServices(
  { credentialsKey, accessKey, origin, repository }: Configuration,
  platform: Pick<Services, 'database' | 'connectSmtp' | 'clientOf' | 'runInBackground'>,
): Promise<Services> {
  return {
    ...platform,
    cipher: await SecretCipher.fromBase64Key(credentialsKey),
    hasher: await Hasher.fromBase64Key(accessKey),
    origin: new URL(origin).origin,
    release: { version: `v${version}`, repository: repository || null },
    now: () => new Date(),
  };
}
