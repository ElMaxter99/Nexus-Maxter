import { encodeBase64Url } from '../src/security/encoding';
import { ORIGIN } from './support';

const USER_PRESENT = 0x01;
const USER_VERIFIED = 0x04;
const CREDENTIAL_INCLUDED = 0x40;
const ICLOUD_KEYCHAIN = 'fbfc3007154e4ecc8c0b6e020557d7bd';

type Overrides = { origin?: string; verified?: boolean; counter?: number };

/** Signs like a real device would, so that the API checks genuine answers. */
export class SoftwarePasskey {
  private constructor(
    private readonly keys: CryptoKeyPair,
    private readonly credentialId: Uint8Array<ArrayBuffer>,
  ) {}

  static async create() {
    const keys = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
      'sign',
      'verify',
    ])) as CryptoKeyPair;
    return new SoftwarePasskey(keys, crypto.getRandomValues(new Uint8Array(16)));
  }

  get id() {
    return encodeBase64Url(this.credentialId);
  }

  async register(challenge: string, { origin, verified, counter }: Overrides = {}) {
    const point = new Uint8Array(
      (await crypto.subtle.exportKey('raw', this.keys.publicKey)) as ArrayBuffer,
    );
    const publicKey = join(
      [0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20],
      point.slice(1, 33),
      [0x22, 0x58, 0x20],
      point.slice(33),
    );
    const data = join(
      await authenticatorData(CREDENTIAL_INCLUDED, verified, counter),
      hexadecimal(ICLOUD_KEYCHAIN),
      [0, this.credentialId.length],
      this.credentialId,
      publicKey,
    );
    const attestationObject = join(
      [0xa3],
      label('fmt'),
      label('none'),
      label('attStmt'),
      [0xa0],
      label('authData'),
      [0x58, data.length],
      data,
    );
    return this.answer({
      clientDataJSON: clientData('webauthn.create', challenge, origin),
      attestationObject,
    });
  }

  async sign(challenge: string, { origin, verified, counter }: Overrides = {}) {
    const data = await authenticatorData(0, verified, counter);
    const clientDataJSON = clientData('webauthn.get', challenge, origin);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', clientDataJSON));
    const signature = await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      this.keys.privateKey,
      join(data, digest),
    );
    return this.answer({
      clientDataJSON,
      authenticatorData: data,
      signature: derSignature(new Uint8Array(signature)),
    });
  }

  private answer(parts: Record<string, Uint8Array>) {
    const response = Object.fromEntries(
      Object.entries(parts).map(([name, bytes]) => [name, encodeBase64Url(bytes)]),
    );
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key',
      authenticatorAttachment: 'platform',
      clientExtensionResults: {},
      response: { ...response, transports: ['internal', 'hybrid'] },
    };
  }
}

function join(...parts: (Uint8Array | number[])[]): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(parts.flatMap((part) => [...part]));
}

function hexadecimal(value: string) {
  return (value.match(/../g) ?? []).map((pair) => Number.parseInt(pair, 16));
}

function label(value: string) {
  return join([0x60 + value.length], new TextEncoder().encode(value));
}

function clientData(type: string, challenge: string, origin = ORIGIN) {
  return new TextEncoder().encode(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
}

async function authenticatorData(flags: number, verified = true, counter = 0) {
  const domain = new TextEncoder().encode(new URL(ORIGIN).hostname);
  return join(
    new Uint8Array(await crypto.subtle.digest('SHA-256', domain)),
    [flags | USER_PRESENT | (verified ? USER_VERIFIED : 0)],
    [counter >>> 24, (counter >>> 16) & 255, (counter >>> 8) & 255, counter & 255],
  );
}

function derSignature(raw: Uint8Array) {
  const integer = (bytes: Uint8Array) => {
    const start = bytes.findIndex((byte) => byte !== 0);
    const digits = bytes.slice(start);
    const padded = (digits[0] ?? 0) > 127 ? join([0], digits) : digits;
    return join([0x02, padded.length], padded);
  };
  const body = join(integer(raw.slice(0, 32)), integer(raw.slice(32)));
  return join([0x30, body.length], body);
}
