import { decodeBase64, encodeBase64 } from './encoding';

export class Hasher {
  private constructor(private readonly key: CryptoKey) {}

  static async fromBase64Key(encodedKey: string): Promise<Hasher> {
    const bytes = decodeBase64(encodedKey);
    if (bytes.length < 32) throw new Error('The access key must have at least 32 bytes');
    const algorithm = { name: 'HMAC', hash: 'SHA-256' };
    return new Hasher(await crypto.subtle.importKey('raw', bytes, algorithm, false, ['sign']));
  }

  async hash(...parts: string[]): Promise<string> {
    return encodeBase64(await this.sign(parts));
  }

  async salt(identifier: string): Promise<string> {
    return encodeBase64((await this.sign(['salt', identifier])).slice(0, 16));
  }

  private async sign(parts: string[]): Promise<Uint8Array> {
    const message = new TextEncoder().encode(JSON.stringify(parts));
    return new Uint8Array(await crypto.subtle.sign('HMAC', this.key, message));
  }
}

export function sameHash(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index++) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}
