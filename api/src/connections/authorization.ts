import type { Session } from '../auth/sessions';
import type { integrationProviders } from '../db/schema';
import { Problem } from '../http/problem';
import { encodeBase64Url } from '../security/encoding';
import { sameHash } from '../security/hashing';
import type { Services } from '../services';

type Provider = (typeof integrationProviders)[number];

const VALID_FOR_MS = 30 * 60_000;

export const redirectUri = ({ origin }: Services, provider: Provider) =>
  `${origin}/connect/${provider}`;

export async function createState(services: Services, session: Session, provider: Provider) {
  const expiresAt = String(services.now().getTime() + VALID_FOR_MS);
  return `${expiresAt}.${await signature(services, session, provider, expiresAt)}`;
}

export async function checkState(
  services: Services,
  session: Session,
  provider: Provider,
  state: string,
) {
  const [expiresAt = '', signed = ''] = state.split('.');
  const expected = await signature(services, session, provider, expiresAt);
  const current = Number(expiresAt) > services.now().getTime();
  if (!current || !sameHash(signed, expected)) throw new Problem('authorizationExpired');
}

export async function codeVerifier({ hasher }: Services, state: string) {
  return urlSafe(await hasher.hash('codeVerifier', state));
}

export async function codeChallenge(verifier: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return encodeBase64Url(new Uint8Array(digest));
}

async function signature(
  { hasher }: Services,
  session: Session,
  provider: Provider,
  expiresAt: string,
) {
  return urlSafe(await hasher.hash('connection', session.id, provider, expiresAt));
}

const urlSafe = (base64: string) =>
  base64.replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
