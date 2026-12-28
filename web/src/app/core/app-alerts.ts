import { computed, effect, Injectable, inject, signal, untracked } from '@angular/core';
import { Api } from './api';
import { Installation } from './installation';
import { SessionStore } from './session';

const LONGEST_WAIT = 10_000;

const isSupported = () =>
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

/** The alerts that this device gets from Nexus itself. */
@Injectable({ providedIn: 'root' })
export class AppAlerts {
  private readonly api = inject(Api);
  private readonly session = inject(SessionStore);
  private readonly installation = inject(Installation);
  private readonly supported = isSupported();
  private readonly permission = signal(this.supported ? Notification.permission : 'denied');
  /** How the server calls this browser, whichever account it belongs to. */
  readonly device = signal<string | undefined>(undefined);
  readonly state = computed(() => {
    if (!this.installation.installed() && this.installation.available()) return 'missing';
    if (!this.supported) return 'unavailable';
    return this.permission() === 'denied' ? 'blocked' : 'ready';
  });

  constructor() {
    if (!this.supported) return;
    void this.recognize();
    document.addEventListener('visibilitychange', () =>
      this.permission.set(Notification.permission),
    );
    const username = computed(() => {
      const session = this.session.current();
      return session?.stage === 'active' && session.user.role === 'user'
        ? session.user.username
        : undefined;
    });
    effect(() => {
      const device = this.device();
      if (device && username()) untracked(() => void this.follow(device));
    });
  }

  /** Safari only asks for permission as the direct answer to a tap, so nothing goes before it. */
  async activate(key: string) {
    this.permission.set(await Notification.requestPermission());
    if (this.permission() !== 'granted') return false;
    const { pushManager } = await registration();
    const subscription = await subscribe(pushManager, key);
    const { p256dh, auth } = subscription.toJSON().keys ?? {};
    await this.api.post('/push/devices', { endpoint: subscription.endpoint, p256dh, auth });
    this.device.set(await deviceId(subscription));
    return true;
  }

  private async recognize() {
    try {
      const found = await navigator.serviceWorker.getRegistration();
      const subscription = await found?.pushManager.getSubscription();
      if (subscription) this.device.set(await deviceId(subscription));
    } catch {
      this.device.set(undefined);
    }
  }

  /** The device goes with the session that is open now, to stop when it is closed. */
  private async follow(device: string) {
    await this.api.post(`/push/devices/${device}/refresh`).catch(() => undefined);
  }
}

function registration() {
  const late = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error('No service worker')), LONGEST_WAIT),
  );
  return Promise.race([navigator.serviceWorker.ready, late]);
}

async function subscribe(manager: PushManager, applicationServerKey: string) {
  const options = { userVisibleOnly: true, applicationServerKey };
  try {
    return await manager.subscribe(options);
  } catch (error) {
    const outdated = await manager.getSubscription();
    if (!outdated) throw error;
    await outdated.unsubscribe();
    return manager.subscribe(options);
  }
}

async function deviceId({ endpoint }: PushSubscription) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
  return btoa(String.fromCharCode(...new Uint8Array(hash)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}
