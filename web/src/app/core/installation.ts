import { Injectable, inject, signal } from '@angular/core';
import { Toasts } from './toasts';

type InstallPrompt = Event & {
  prompt: () => Promise<unknown>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

/** Safari has no way to offer it: the person adds Nexus to the home screen by hand. */
const isApple = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1);

const isInstalled = () =>
  matchMedia('(display-mode: standalone)').matches ||
  ('standalone' in navigator && navigator.standalone === true);

@Injectable({ providedIn: 'root' })
export class Installation {
  private readonly toasts = inject(Toasts);
  private readonly offer = signal<InstallPrompt | undefined>(undefined);
  private readonly done = signal(isInstalled());
  readonly byHand = isApple();
  readonly installed = this.done.asReadonly();
  readonly installing = signal(false);

  constructor() {
    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      this.offer.set(event as InstallPrompt);
    });
    window.addEventListener('appinstalled', () => {
      this.done.set(true);
      this.installing.set(false);
      this.toasts.show('Nexus instalado');
    });
  }

  available() {
    return this.byHand || this.offer() !== undefined;
  }

  async install() {
    const offer = this.offer();
    if (!offer) return;
    this.installing.set(true);
    await offer.prompt();
    const { outcome } = await offer.userChoice;
    if (outcome === 'accepted') return;
    this.installing.set(false);
    this.offer.set(undefined);
  }
}
