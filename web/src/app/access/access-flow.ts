import { Injectable, signal } from '@angular/core';

export const RESEND_AFTER = 45;
export const CODE_LIFETIME = 10 * 60;

@Injectable({ providedIn: 'root' })
export class AccessFlow {
  readonly identifier = signal('');
  readonly requestedAt = signal<number | null>(null);

  codeRequested(identifier: string) {
    this.identifier.set(identifier);
    this.requestedAt.set(Date.now());
  }

  secondsSinceRequest() {
    const requestedAt = this.requestedAt();
    return requestedAt === null ? null : Math.floor((Date.now() - requestedAt) / 1000);
  }
}
