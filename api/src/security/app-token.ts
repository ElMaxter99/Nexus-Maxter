import { decodeBase64, encodeBase64Url } from './encoding';

const PKCS8_VERSION = [0x02, 0x01, 0x00];
const RSA_ALGORITHM = [
  0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00,
];
const ALGORITHM = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
const REUSED_FOR_MS = 5 * 60_000;

let latest: { issuer: string; privateKey: string; signedAt: number; token: string } | undefined;

// Signing takes over 1 ms of the 10 ms of CPU that Cloudflare's free plan gives each request.
export async function appToken(issuer: string, privateKey: string, now: Date) {
  const time = now.getTime();
  if (latest?.issuer === issuer && latest.privateKey === privateKey) {
    const age = time - latest.signedAt;
    if (age >= 0 && age < REUSED_FOR_MS) return latest.token;
  }
  const token = await signAppToken(issuer, privateKey, now);
  latest = { issuer, privateKey, signedAt: time, token };
  return token;
}

export async function signAppToken(issuer: string, privateKey: string, now: Date) {
  const key = await crypto.subtle.importKey('pkcs8', readPrivateKey(privateKey), ALGORITHM, false, [
    'sign',
  ]);
  const seconds = Math.floor(now.getTime() / 1000);
  const encode = (value: object) =>
    encodeBase64Url(new TextEncoder().encode(JSON.stringify(value)));
  const unsigned = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({
    iat: seconds - 60,
    exp: seconds + 540,
    iss: issuer,
  })}`;
  const signature = await crypto.subtle.sign(
    ALGORITHM.name,
    key,
    new TextEncoder().encode(unsigned),
  );
  return `${unsigned}.${encodeBase64Url(new Uint8Array(signature))}`;
}

function readPrivateKey(pem: string): Uint8Array<ArrayBuffer> {
  const [, kind, body] =
    /-----BEGIN (RSA PRIVATE KEY|PRIVATE KEY)-----([\s\S]+)-----END \1-----/.exec(pem) ?? [];
  if (!body) throw new Error('Unknown private key format');
  const bytes = decodeBase64(body.replace(/\s/g, ''));
  if (kind === 'PRIVATE KEY') return bytes;
  return element(0x30, [...PKCS8_VERSION, ...RSA_ALGORITHM, ...element(0x04, bytes)]);
}

function element(tag: number, content: ArrayLike<number>): Uint8Array<ArrayBuffer> {
  const bytes = Uint8Array.from(content);
  const size: number[] = [];
  for (let rest = bytes.length; rest > 0; rest >>= 8) size.unshift(rest & 0xff);
  const length = bytes.length < 0x80 ? [bytes.length] : [0x80 | size.length, ...size];
  const result = new Uint8Array(1 + length.length + bytes.length);
  result.set([tag, ...length]);
  result.set(bytes, 1 + length.length);
  return result;
}
