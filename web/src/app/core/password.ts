import { Injectable, inject } from '@angular/core';
import { Api } from './api';

export const MINIMUM_LENGTH = 12;
const ITERATIONS = 600_000;
const LOOKUP_TIMEOUT = 4_000;

export type NewPassword = { salt: string; proof: string };

@Injectable({ providedIn: 'root' })
export class Passwords {
  private readonly api = inject(Api);

  async prove(identifier: string, password: string) {
    const { salt, iterations } = await this.api.post<{ salt: string; iterations: number }>(
      '/auth/password/challenge',
      { identifier },
    );
    return deriveProof(password, salt, iterations);
  }

  async create(password: string): Promise<NewPassword> {
    const salt = toBase64(crypto.getRandomValues(new Uint8Array(16)));
    return { salt, proof: await deriveProof(password, salt, ITERATIONS) };
  }

  /** Only the first five characters of the hash leave the browser. */
  async isKnown(password: string): Promise<boolean> {
    const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(password));
    const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
    try {
      const response = await fetch(`https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`, {
        headers: { 'Add-Padding': 'true' },
        signal: AbortSignal.timeout(LOOKUP_TIMEOUT),
      });
      if (!response.ok) return false;
      return (await response.text())
        .split('\n')
        .map((line) => line.trim().split(':'))
        .some(([suffix, count]) => suffix === hash.slice(5) && Number(count) > 0);
    } catch {
      return false;
    }
  }
}

export async function deriveProof(password: string, salt: string, iterations: number) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password.normalize('NFKC')),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: fromBase64(salt), iterations },
    key,
    256,
  );
  return toBase64(new Uint8Array(bits));
}

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
