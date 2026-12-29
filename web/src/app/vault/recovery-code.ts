import { bech32 } from '@scure/base';
import { identityToRecipient } from 'age-encryption';

/** Without I, L, O or U, which are easy to mistake when reading them on paper. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const LENGTH = 30;
const GROUP = 5;

export function createCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(LENGTH));
  return [...bytes].map((byte) => ALPHABET[byte % ALPHABET.length]).join('');
}

export const groupsOf = (code: string) =>
  Array.from({ length: LENGTH / GROUP }, (_, index) =>
    code.slice(index * GROUP, (index + 1) * GROUP),
  );

export const writtenCode = (code: string) => groupsOf(code).join('-');

export const cleanCode = (text: string) =>
  text
    .toUpperCase()
    .replace(/[\s.\-–—_]/g, '')
    .replaceAll('O', '0')
    .replace(/[IL]/g, '1');

export function readCode(text: string) {
  const code = cleanCode(text);
  const isValid = code.length === LENGTH && [...code].every((letter) => ALPHABET.includes(letter));
  return isValid ? code : undefined;
}

/** The same code always gives the same key, so there is nothing else to keep. */
export async function openCode(code: string) {
  const identity = await deriveIdentity(new TextEncoder().encode(code), 'nexus recovery v1');
  return { identity, recipient: await identityToRecipient(identity) };
}

export async function deriveIdentity(secret: Uint8Array<ArrayBuffer>, purpose: string) {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  const info = new TextEncoder().encode(purpose);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info },
    key,
    256,
  );
  return bech32.encodeFromBytes('AGE-SECRET-KEY-', new Uint8Array(bits)).toUpperCase();
}
