import { decodeBase64, encodeBase64 } from './encoding';

export type SecretContext =
  | { userId: string; connectionId: string }
  | { userId: string; use: 'authenticatorApp' }
  | { use: 'mail' | 'githubIntegration' | 'vercelIntegration' | 'telegramIntegration' | 'push' };

const FORMAT = 'v1';
const IV_BYTES = 12;
const KEY_BYTES = 32;

export class SecretCipher {
  private constructor(private readonly key: CryptoKey) {}

  static async fromBase64Key(encodedKey: string): Promise<SecretCipher> {
    const bytes = decodeBase64(encodedKey);
    if (bytes.length !== KEY_BYTES) throw new Error('The encryption key must have 32 bytes');
    const key = await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, [
      'encrypt',
      'decrypt',
    ]);
    return new SecretCipher(key);
  }

  async encrypt(secret: string, context: SecretContext): Promise<string> {
    const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
    const encrypted = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: bindTo(context) },
      this.key,
      new TextEncoder().encode(secret),
    );
    return [FORMAT, encodeBase64(iv), encodeBase64(new Uint8Array(encrypted))].join('.');
  }

  /** Gives nothing back when the key is not the one that encrypted the secret. */
  async open(stored: string, context: SecretContext): Promise<string | undefined> {
    try {
      return await this.decrypt(stored, context);
    } catch (error) {
      console.error('A stored secret does not open with the current key', error);
      return undefined;
    }
  }

  async decrypt(stored: string, context: SecretContext): Promise<string> {
    const [format, iv, encrypted, ...rest] = stored.split('.');
    if (format !== FORMAT || !iv || !encrypted || rest.length > 0) {
      throw new Error('Unknown secret format');
    }
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: decodeBase64(iv), additionalData: bindTo(context) },
      this.key,
      decodeBase64(encrypted),
    );
    return new TextDecoder().decode(decrypted);
  }
}

function bindTo(context: SecretContext) {
  const parts =
    'connectionId' in context
      ? [context.userId, context.connectionId]
      : ['use', context.use, 'userId' in context ? context.userId : ''];
  return new TextEncoder().encode(JSON.stringify(parts));
}
