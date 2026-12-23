import { encodeBase64 } from './encoding';

const RECOVERY_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

export function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(length));
}

export function randomToken(): string {
  return encodeBase64(randomBytes(32)).replace(/[+/=]/g, (character) =>
    character === '+' ? '-' : character === '/' ? '_' : '',
  );
}

export function randomDigits(): string {
  const limit = 4_294_000_000;
  const [value = limit] = crypto.getRandomValues(new Uint32Array(1));
  return value >= limit ? randomDigits() : String(value % 1_000_000).padStart(6, '0');
}

export function randomRecoveryCode(): string {
  let code = '';
  while (code.length < 8) {
    for (const byte of randomBytes(16)) {
      const letter = RECOVERY_ALPHABET[byte & 31];
      if (letter && code.length < 8) code += letter;
    }
  }
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}
