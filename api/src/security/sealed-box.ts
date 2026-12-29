import { blake2b } from '@noble/hashes/blake2.js';
import nacl from 'tweetnacl';

/** Encrypts like libsodium's sealed box, which is how GitHub receives secrets. */
export function seal(value: string, publicKey: string): string {
  const recipient = Uint8Array.from(atob(publicKey), (character) => character.charCodeAt(0));
  const sender = nacl.box.keyPair();
  const nonce = blake2b(Uint8Array.of(...sender.publicKey, ...recipient), {
    dkLen: nacl.box.nonceLength,
  });
  const box = nacl.box(new TextEncoder().encode(value), nonce, recipient, sender.secretKey);
  return btoa(String.fromCharCode(...sender.publicKey, ...box));
}
