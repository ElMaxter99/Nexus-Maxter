import { decodeBase32, encodeBase32 } from './encoding';
import { sameHash } from './hashing';
import { randomBytes } from './random';

const STEP_MS = 30_000;

export function createAuthenticatorSecret(): string {
  return encodeBase32(randomBytes(20));
}

export function authenticatorUri(secret: string, account: string): string {
  return `otpauth://totp/Nexus:${encodeURIComponent(account)}?secret=${secret}&issuer=Nexus`;
}

export async function matchingStep(
  secret: string,
  code: string,
  now: Date,
): Promise<number | null> {
  const current = Math.floor(now.getTime() / STEP_MS);
  for (const step of [current, current - 1, current + 1]) {
    if (sameHash(await authenticatorCode(secret, step), code)) return step;
  }
  return null;
}

export async function authenticatorCode(secret: string, step: number): Promise<string> {
  const algorithm = { name: 'HMAC', hash: 'SHA-1' };
  const key = await crypto.subtle.importKey('raw', decodeBase32(secret), algorithm, false, [
    'sign',
  ]);
  const counter = new DataView(new ArrayBuffer(8));
  counter.setBigUint64(0, BigInt(step));
  const signature = new DataView(await crypto.subtle.sign('HMAC', key, counter.buffer));
  const offset = signature.getUint8(signature.byteLength - 1) & 0xf;
  const value = signature.getUint32(offset) & 0x7fffffff;
  return String(value % 1_000_000).padStart(6, '0');
}
