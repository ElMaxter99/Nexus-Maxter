import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  type VerifiedAuthenticationResponse,
  type VerifiedRegistrationResponse,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { decodeCredentialPublicKey } from '@simplewebauthn/server/helpers';
import { and, count, desc, eq, gt, isNull, lte } from 'drizzle-orm';
import type { z } from 'zod';
import {
  passkeyChallenges,
  type passkeyKinds,
  type passkeyPurposes,
  passkeys,
  users,
} from '../db/schema';
import { Problem } from '../http/problem';
import type { newPasskey, passkeyAnswer } from '../http/request';
import { decodeBase64Url, encodeBase64Url } from '../security/encoding';
import type { Services } from '../services';
import type { User } from './users';

type Purpose = (typeof passkeyPurposes)[number];
type Kind = (typeof passkeyKinds)[number];
type NewPasskey = z.infer<typeof newPasskey>;
type PasskeyAnswer = z.infer<typeof passkeyAnswer>;

const TIMEOUT = 5 * 60_000;
const CHALLENGE_DURATION = 10 * 60_000;
const ES256 = -7;
const RS256 = -257;

const providers: Record<string, string> = {
  'fbfc3007-154e-4ecc-8c0b-6e020557d7bd': 'Llavero de iCloud',
  'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4': 'Gestor de contraseñas de Google',
  '08987058-cadc-4b81-b6e1-30de50dcbe96': 'Windows Hello',
  'bada5566-a7aa-401f-bd96-45619a55120d': '1Password',
  'd548826e-79b4-db40-a3d8-11116f7e8349': 'Bitwarden',
};

const visible = {
  id: passkeys.id,
  name: passkeys.name,
  kind: passkeys.kind,
  createdAt: passkeys.createdAt,
  lastUsedAt: passkeys.lastUsedAt,
};

const relyingParty = ({ origin }: Services) => new URL(origin).hostname;

export function listPasskeys({ database }: Services, userId: string) {
  return database
    .select(visible)
    .from(passkeys)
    .where(eq(passkeys.userId, userId))
    .orderBy(desc(passkeys.createdAt));
}

export async function startPasskeyRegistration(services: Services, user: User) {
  const options = await generateRegistrationOptions({
    rpName: 'Nexus',
    rpID: relyingParty(services),
    userID: new TextEncoder().encode(user.id),
    userName: user.username,
    userDisplayName: user.username,
    timeout: TIMEOUT,
    attestationType: 'none',
    supportedAlgorithmIDs: [ES256, RS256],
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    excludeCredentials: await usableBy(services, user.id),
  });
  await rememberChallenge(services, options.challenge, 'registration', user.id);
  return options;
}

export async function finishPasskeyRegistration(
  services: Services,
  userId: string,
  answer: NewPasskey,
  device: string,
) {
  const { registrationInfo } = await verified<VerifiedRegistrationResponse>(() =>
    verifyRegistrationResponse({
      response: answer,
      expectedChallenge: (challenge) =>
        consumeChallenge(services, challenge, 'registration', userId),
      expectedOrigin: services.origin,
      expectedRPID: relyingParty(services),
      requireUserVerification: true,
      supportedAlgorithmIDs: [ES256, RS256],
    }),
  );
  if (!registrationInfo) throw new Problem('passkeyRejected');
  const { credential, aaguid } = registrationInfo;
  const { transports } = answer.response;
  const [created] = await services.database
    .insert(passkeys)
    .values({
      id: credential.id,
      userId,
      name: providers[aaguid] ?? device,
      kind: kindOf(transports, answer.authenticatorAttachment, device),
      publicKey: encodeBase64Url(credential.publicKey),
      counter: credential.counter,
      transports,
      createdAt: services.now(),
    })
    .onConflictDoNothing()
    .returning(visible);
  if (!created) throw new Problem('alreadyDone');
  return created;
}

export async function renamePasskey(
  { database }: Services,
  userId: string,
  id: string,
  name: string,
) {
  const renamed = await database
    .update(passkeys)
    .set({ name })
    .where(and(eq(passkeys.userId, userId), eq(passkeys.id, id)))
    .returning({ id: passkeys.id });
  if (renamed.length === 0) throw new Problem('notFound');
}

export async function removePasskey({ database }: Services, userId: string, id: string) {
  const [removed] = await database
    .delete(passkeys)
    .where(and(eq(passkeys.userId, userId), eq(passkeys.id, id)))
    .returning({ name: passkeys.name });
  if (!removed) throw new Problem('notFound');
  return removed;
}

export async function removePasskeys({ database }: Services, userId: string) {
  await database.delete(passkeys).where(eq(passkeys.userId, userId));
}

export async function countPasskeys({ database }: Services, userId: string) {
  const [row] = await database
    .select({ total: count() })
    .from(passkeys)
    .where(eq(passkeys.userId, userId));
  return row?.total ?? 0;
}

export async function startPasskeyAccess(services: Services) {
  const options = await authenticationOptions(services);
  await rememberChallenge(services, options.challenge, 'access', null);
  return options;
}

export function finishPasskeyAccess(services: Services, answer: PasskeyAnswer): Promise<User> {
  return checkPasskey(services, answer, 'access', null);
}

export async function startPasskeyConfirmation(services: Services, userId: string) {
  const options = await authenticationOptions(services, await usableBy(services, userId));
  await rememberChallenge(services, options.challenge, 'confirmation', userId);
  return options;
}

export async function finishPasskeyConfirmation(
  services: Services,
  userId: string,
  answer: PasskeyAnswer,
) {
  await checkPasskey(services, answer, 'confirmation', userId);
}

function authenticationOptions(
  services: Services,
  allowCredentials?: Awaited<ReturnType<typeof usableBy>>,
) {
  return generateAuthenticationOptions({
    rpID: relyingParty(services),
    timeout: TIMEOUT,
    userVerification: 'required',
    ...(allowCredentials && { allowCredentials }),
  });
}

function usableBy({ database }: Services, userId: string) {
  return database
    .select({ id: passkeys.id, transports: passkeys.transports })
    .from(passkeys)
    .where(eq(passkeys.userId, userId));
}

/** The person signs something specific, so the challenge is its digest instead of a random one. */
export async function verifyPasskeySignature(
  services: Services,
  userId: string,
  answer: PasskeyAnswer,
  text: string,
) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  await verifyPasskey(services, answer, userId, encodeBase64Url(new Uint8Array(digest)));
}

/** What a server needs to accept the versions signed with this passkey. */
export async function describeSigner(services: Services, userId: string, id: string) {
  const [found] = await services.database
    .select({ publicKey: passkeys.publicKey })
    .from(passkeys)
    .where(and(eq(passkeys.userId, userId), eq(passkeys.id, id)));
  if (!found) throw new Problem('notFound');
  return {
    id,
    type: 'webauthn',
    publicKey: await exportKey(decodeBase64Url(found.publicKey)),
    origin: services.origin,
    relyingParty: relyingParty(services),
  };
}

const EC = 2;
const RSA = 3;

async function exportKey(encoded: Uint8Array<ArrayBuffer>) {
  const found = decodeCredentialPublicKey(encoded) as unknown as Map<number, unknown>;
  const text = (key: number) => {
    const value = found.get(key);
    if (!(value instanceof Uint8Array)) throw new Problem('notSupported');
    return encodeBase64Url(new Uint8Array(value));
  };
  const read = (key: JsonWebKey, algorithm: { name: string; namedCurve?: string; hash?: string }) =>
    crypto.subtle.importKey('jwk', key, algorithm, true, ['verify']);
  const type = found.get(1);
  if (type !== EC && type !== RSA) throw new Problem('notSupported');
  const key =
    type === EC
      ? await read(
          { kty: 'EC', crv: 'P-256', x: text(-2), y: text(-3) },
          { name: 'ECDSA', namedCurve: 'P-256' },
        )
      : await read(
          { kty: 'RSA', n: text(-1), e: text(-2) },
          { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        );
  const exported = (await crypto.subtle.exportKey('spki', key)) as ArrayBuffer;
  return btoa(String.fromCharCode(...new Uint8Array(exported)));
}

const checkPasskey = (
  services: Services,
  answer: PasskeyAnswer,
  purpose: Purpose,
  owner: string | null,
) =>
  verifyPasskey(services, answer, owner, (challenge) =>
    consumeChallenge(services, challenge, purpose, owner),
  );

async function verifyPasskey(
  services: Services,
  answer: PasskeyAnswer,
  owner: string | null,
  expectedChallenge: string | ((challenge: string) => Promise<boolean>),
): Promise<User> {
  const { database, now } = services;
  const [found] = await database
    .select({ passkey: passkeys, user: users })
    .from(passkeys)
    .innerJoin(users, eq(users.id, passkeys.userId))
    .where(eq(passkeys.id, answer.id));
  if (!found || (owner && found.user.id !== owner)) throw new Problem('passkeyRejected');
  const { passkey, user } = found;
  const { authenticationInfo } = await verified<VerifiedAuthenticationResponse>(() =>
    verifyAuthenticationResponse({
      response: answer,
      expectedChallenge,
      expectedOrigin: services.origin,
      expectedRPID: relyingParty(services),
      requireUserVerification: true,
      credential: {
        id: passkey.id,
        publicKey: decodeBase64Url(passkey.publicKey),
        counter: passkey.counter,
      },
    }),
  );
  await database
    .update(passkeys)
    .set({ counter: authenticationInfo.newCounter, lastUsedAt: now() })
    .where(eq(passkeys.id, passkey.id));
  return user;
}

async function verified<Result extends { verified: boolean }>(check: () => Promise<Result>) {
  const result = await check().catch(() => undefined);
  if (!result?.verified) throw new Problem('passkeyRejected');
  return result;
}

async function rememberChallenge(
  { database, now }: Services,
  challenge: string,
  purpose: Purpose,
  userId: string | null,
) {
  await database.delete(passkeyChallenges).where(lte(passkeyChallenges.expiresAt, now()));
  const expiresAt = new Date(now().getTime() + CHALLENGE_DURATION);
  await database.insert(passkeyChallenges).values({ challenge, purpose, userId, expiresAt });
}

async function consumeChallenge(
  { database, now }: Services,
  challenge: string,
  purpose: Purpose,
  userId: string | null,
) {
  const consumed = await database
    .delete(passkeyChallenges)
    .where(
      and(
        eq(passkeyChallenges.challenge, challenge),
        eq(passkeyChallenges.purpose, purpose),
        userId ? eq(passkeyChallenges.userId, userId) : isNull(passkeyChallenges.userId),
        gt(passkeyChallenges.expiresAt, now()),
      ),
    )
    .returning();
  return consumed.length > 0;
}

function kindOf(
  transports: string[],
  attachment: NewPasskey['authenticatorAttachment'],
  device: string,
): Kind {
  const mobile = /^(iPhone|iPad|Android)/.test(device);
  const builtIn = transports.includes('internal') || transports.includes('hybrid');
  if (!builtIn && (transports.length > 0 || attachment === 'cross-platform')) return 'key';
  return mobile || attachment === 'cross-platform' ? 'phone' : 'computer';
}
