import { InjectionToken } from '@angular/core';

const SCRIPT = /\bmain-[\w-]+\.js\b/;

/** The page in the browser, as the browser itself sees it. */
export const PAGE_COPY = new InjectionToken('PAGE_COPY', {
  factory: () => ({
    /** Whether the service worker, and not the network, brought this page. */
    stored: !!navigator.serviceWorker?.controller,
    reload: () => location.reload(),
    async isOld() {
      const own = [...document.scripts].map(({ src }) => SCRIPT.exec(src)?.[0]).find(Boolean);
      const response = await fetch('/?ngsw-bypass=true', { cache: 'no-store' });
      const latest = response.ok && SCRIPT.exec(await response.text())?.[0];
      return !!own && !!latest && own !== latest;
    },
    async erase() {
      const registrations = (await navigator.serviceWorker?.getRegistrations()) ?? [];
      await Promise.all(registrations.map((registration) => registration.unregister()));
      const names = (await caches.keys()).filter((name) => name.startsWith('ngsw:'));
      await Promise.all(names.map((name) => caches.delete(name)));
    },
  }),
});
