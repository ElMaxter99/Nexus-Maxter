import { Injectable, inject } from '@angular/core';
import { SwUpdate } from '@angular/service-worker';
import { Toasts } from './toasts';

const CHECK_EVERY = 60 * 60_000;

/** Tells when a newer Nexus is ready, and leaves the moment to the person. */
@Injectable({ providedIn: 'root' })
export class Updates {
  private readonly worker = inject(SwUpdate);
  private readonly toasts = inject(Toasts);
  private checkedAt = Date.now();

  constructor() {
    if (!this.worker.isEnabled) return;
    this.worker.versionUpdates.subscribe(({ type }) => {
      if (type === 'VERSION_READY') this.offer();
    });
    this.worker.unrecoverable.subscribe(() => this.offer());
    document.addEventListener('visibilitychange', () => void this.check());
  }

  private offer() {
    const run = () => document.location.reload();
    this.toasts.keep('Hay una versión nueva', { label: 'Actualizar', run });
  }

  private async check() {
    if (document.hidden || Date.now() - this.checkedAt < CHECK_EVERY) return;
    this.checkedAt = Date.now();
    await this.worker.checkForUpdate().catch(() => false);
  }
}
