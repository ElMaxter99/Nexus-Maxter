export type CredentialOwner = { userId: string; connectionId: string };

const FORMAT = 'v1';
const IV_BYTES = 12;
const KEY_BYTES = 32;

export class CredentialCipher {
  private constructor(private readonly key: CryptoKey) {}

  static async fromBase64Key(encodedKey: string): Promise<CredentialCipher> {
    const bytes = decode(encodedKey);
    if (bytes.length !== KEY_BYTES) throw new Error('The encryption key must have 32 bytes');
    const key = await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, [
      'encrypt',
      'decrypt',
    ]);
    return new CredentialCipher(key);
  }

  async encrypt(credential: string, owner: CredentialOwner): Promise<string> {
    const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
    const encrypted = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: bindTo(owner) },
      this.key,
      new TextEncoder().encode(credential),
    );
    return [FORMAT, encode(iv), encode(new Uint8Array(encrypted))].join('.');
  }

  async decrypt(stored: string, owner: CredentialOwner): Promise<string> {
    const [format, iv, encrypted, ...rest] = stored.split('.');
    if (format !== FORMAT || !iv || !encrypted || rest.length > 0) {
      throw new Error('Unknown credential format');
    }
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: decode(iv), additionalData: bindTo(owner) },
      this.key,
      decode(encrypted),
    );
    return new TextDecoder().decode(decrypted);
  }
}

function bindTo(owner: CredentialOwner) {
  return new TextEncoder().encode(JSON.stringify([owner.userId, owner.connectionId]));
}

function encode(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function decode(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}
