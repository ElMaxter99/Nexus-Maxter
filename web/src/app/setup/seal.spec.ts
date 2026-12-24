import nacl from 'tweetnacl';
import { seal, sealNonce } from './seal';

const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

describe('seal', () => {
  it('can only be opened by the owner of the key', () => {
    const owner = nacl.box.keyPair();
    const sealed = Uint8Array.from(atob(seal('clave ñ €', base64(owner.publicKey))), (character) =>
      character.charCodeAt(0),
    );
    const sender = sealed.slice(0, 32);
    const box = sealed.slice(32);
    const nonce = sealNonce(sender, owner.publicKey);

    const opened = nacl.box.open(box, nonce, sender, owner.secretKey);
    expect(opened && new TextDecoder().decode(opened)).toBe('clave ñ €');
    expect(nacl.box.open(box, nonce, sender, nacl.box.keyPair().secretKey)).toBeNull();
  });

  it('never repeats itself', () => {
    const key = base64(nacl.box.keyPair().publicKey);
    expect(seal('igual', key)).not.toBe(seal('igual', key));
  });
});
