import { describe, expect, it } from 'vitest';
import { CredentialCipher } from '../src/security/credential-cipher';

const key = btoa('k'.repeat(32));
const owner = { userId: 'ana', connectionId: 'vercel' };

describe('CredentialCipher', () => {
  it('recovers the credential without storing it in clear', async () => {
    const cipher = await CredentialCipher.fromBase64Key(key);
    const stored = await cipher.encrypt('contraseña-ficticia', owner);

    expect(stored).not.toContain('ficticia');
    expect(await cipher.decrypt(stored, owner)).toBe('contraseña-ficticia');
    expect(await cipher.encrypt('contraseña-ficticia', owner)).not.toBe(stored);
  });

  it.each([
    { userId: 'leo', connectionId: 'vercel' },
    { userId: 'ana', connectionId: 'render' },
  ])('rejects a credential moved to %o', async (other) => {
    const cipher = await CredentialCipher.fromBase64Key(key);
    const stored = await cipher.encrypt('demo', owner);

    await expect(cipher.decrypt(stored, other)).rejects.toThrow();
  });

  it('rejects another key, a tampered value and an unknown format', async () => {
    const cipher = await CredentialCipher.fromBase64Key(key);
    const other = await CredentialCipher.fromBase64Key(btoa('x'.repeat(32)));
    const stored = await cipher.encrypt('demo', owner);
    const [format, iv, encrypted = ''] = stored.split('.');
    const tampered = `${format}.${iv}.${encrypted.startsWith('A') ? 'B' : 'A'}${encrypted.slice(1)}`;

    await expect(other.decrypt(stored, owner)).rejects.toThrow();
    await expect(cipher.decrypt(tampered, owner)).rejects.toThrow();
    await expect(cipher.decrypt('v2.a.b', owner)).rejects.toThrow('Unknown credential format');
  });

  it('requires a 32-byte key', async () => {
    await expect(CredentialCipher.fromBase64Key(btoa('short'))).rejects.toThrow('32 bytes');
  });
});
