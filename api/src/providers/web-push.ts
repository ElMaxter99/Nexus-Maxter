import { z } from 'zod';
import { Problem } from '../http/problem';
import { decodeBase64Url, encodeBase64Url } from '../security/encoding';
import { randomBytes } from '../security/random';
import { call, rejection } from './request';

const PUSH_SERVICES = [
  /^fcm\.googleapis\.com$/,
  /^web\.push\.apple\.com$/,
  /\.push\.services\.mozilla\.com$/,
  /\.notify\.windows\.com$/,
];
const CURVE = { name: 'ECDH', namedCurve: 'P-256' };
const SIGNATURE = { name: 'ECDSA', namedCurve: 'P-256' };
const PUBLIC_KEY_BYTES = 65;
const AUTH_BYTES = 16;
const RECORD_BYTES = 4096;
const LAST_RECORD = 2;
const DAY_SECONDS = 24 * 60 * 60;
const TOKEN_SECONDS = 12 * 60 * 60;

const encoder = new TextEncoder();

const bytesOf = (length: number) =>
  z
    .string()
    .regex(/^[\w-]{1,200}$/)
    .refine((value) => decodedLength(value) === length);

/** Only the services of the browsers are written to, never any address that a page asks for. */
export const pushTarget = z.object({
  endpoint: z
    .url({ protocol: /^https$/ })
    .max(1000)
    .refine((url) => PUSH_SERVICES.some((service) => service.test(new URL(url).host))),
  p256dh: bytesOf(PUBLIC_KEY_BYTES),
  auth: bytesOf(AUTH_BYTES),
});
export type PushTarget = z.infer<typeof pushTarget>;
/** Workers and Node type the other key of the exchange in different ways. */
type DeriveAlgorithm = Parameters<SubtleCrypto['deriveBits']>[0];
export type PushKey = { publicKey: string; privateKey: JsonWebKey };

export async function createPushKey(): Promise<PushKey> {
  const pair = (await crypto.subtle.generateKey(SIGNATURE, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  return {
    publicKey: encodeBase64Url(await exportPublicKey(pair)),
    privateKey: (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey,
  };
}

/** Rejected with reason `missing` when the browser no longer has the subscription. */
export async function sendPush(
  { key, origin, now }: { key: PushKey; origin: string; now: Date },
  target: PushTarget,
  message: object,
) {
  const response = await call(target.endpoint, {
    method: 'POST',
    headers: {
      authorization: await authorization(key, target.endpoint, origin, now),
      'content-encoding': 'aes128gcm',
      'content-type': 'application/octet-stream',
      ttl: String(DAY_SECONDS),
      urgency: 'high',
    },
    body: await encrypt(target, encoder.encode(JSON.stringify(message))),
  });
  if (response.status === 410) throw new Problem('providerRejected', { reason: 'missing' });
  if (!response.ok) throw rejection(response);
}

async function authorization(key: PushKey, endpoint: string, origin: string, now: Date) {
  const encode = (value: object) => encodeBase64Url(encoder.encode(JSON.stringify(value)));
  const content = [
    encode({ typ: 'JWT', alg: 'ES256' }),
    encode({
      aud: new URL(endpoint).origin,
      exp: Math.floor(now.getTime() / 1000) + TOKEN_SECONDS,
      sub: origin,
    }),
  ].join('.');
  const privateKey = await crypto.subtle.importKey('jwk', key.privateKey, SIGNATURE, false, [
    'sign',
  ]);
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    encoder.encode(content),
  );
  return `vapid t=${content}.${encodeBase64Url(new Uint8Array(signature))}, k=${key.publicKey}`;
}

/** The encryption of RFC 8291, in a single record. */
async function encrypt({ p256dh, auth }: PushTarget, text: Uint8Array) {
  const receiver = decodeBase64Url(p256dh);
  const pair = (await crypto.subtle.generateKey(CURVE, true, ['deriveBits'])) as CryptoKeyPair;
  const sender = await exportPublicKey(pair);
  const shared = await sharedSecret(pair.privateKey, receiver);
  const salt = randomBytes(16);
  const info = join(encoder.encode('WebPush: info\0'), receiver, sender);
  const secret = await derive(shared, decodeBase64Url(auth), info, 32);
  const contentKey = await derive(
    secret,
    salt,
    encoder.encode('Content-Encoding: aes128gcm\0'),
    16,
  );
  const nonce = await derive(secret, salt, encoder.encode('Content-Encoding: nonce\0'), 12);
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce },
    await crypto.subtle.importKey('raw', contentKey, 'AES-GCM', false, ['encrypt']),
    join(text, Uint8Array.of(LAST_RECORD)),
  );
  const recordSize = new Uint8Array(4);
  new DataView(recordSize.buffer).setUint32(0, RECORD_BYTES);
  return join(salt, recordSize, Uint8Array.of(sender.length), sender, new Uint8Array(encrypted));
}

async function sharedSecret(privateKey: CryptoKey, receiver: Uint8Array<ArrayBuffer>) {
  try {
    const publicKey = await crypto.subtle.importKey('raw', receiver, CURVE, false, []);
    const algorithm = {
      name: 'ECDH',
      public: publicKey,
    } as unknown as DeriveAlgorithm;
    return new Uint8Array(await crypto.subtle.deriveBits(algorithm, privateKey, 256));
  } catch {
    throw new Problem('providerRejected', { reason: 'missing' });
  }
}

async function derive(
  secret: Uint8Array<ArrayBuffer>,
  salt: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  length: number,
) {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  const algorithm = { name: 'HKDF', hash: 'SHA-256', salt, info };
  return new Uint8Array(await crypto.subtle.deriveBits(algorithm, key, length * 8));
}

const exportPublicKey = async ({ publicKey }: CryptoKeyPair) =>
  new Uint8Array((await crypto.subtle.exportKey('raw', publicKey)) as ArrayBuffer);

function join(...parts: Uint8Array[]) {
  const whole = new Uint8Array(parts.reduce((total, { length }) => total + length, 0));
  let position = 0;
  for (const part of parts) {
    whole.set(part, position);
    position += part.length;
  }
  return whole;
}

function decodedLength(value: string) {
  try {
    return decodeBase64Url(value).length;
  } catch {
    return 0;
  }
}
