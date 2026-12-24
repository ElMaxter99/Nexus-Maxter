import { blake2b } from '@noble/hashes/blake2.js';
import nacl from 'tweetnacl';

/** Encrypts like libsodium's sealed box: only the owner of the key can read it. */
export function seal(value: string, publicKey: string): string {
  const recipient = Uint8Array.from(atob(publicKey), (character) => character.charCodeAt(0));
  const sender = nacl.box.keyPair();
  const nonce = sealNonce(sender.publicKey, recipient);
  const message = Uint8Array.from(new TextEncoder().encode(value));
  const box = nacl.box(message, nonce, recipient, sender.secretKey);
  return btoa(String.fromCharCode(...sender.publicKey) + Array.from(box, toCharacter).join(''));
}

export function sealNonce(sender: Uint8Array, recipient: Uint8Array) {
  return blake2b(Uint8Array.of(...sender, ...recipient), { dkLen: nacl.box.nonceLength });
}

const toCharacter = (byte: number) => String.fromCharCode(byte);
