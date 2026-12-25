import { InjectionToken, inject } from '@angular/core';
import { SwUpdate } from '@angular/service-worker';

const LONGEST_WAIT = 10_000;

/** The page still open, and its copy in the browser, belong to the version just replaced. */
export const goAfterDeploying = new InjectionToken('goAfterDeploying', {
  factory: () => {
    const worker = inject(SwUpdate);
    const refreshCopy = async () => {
      if (await worker.checkForUpdate()) await worker.activateUpdate();
    };
    return async (address: string) => {
      if (worker.isEnabled && navigator.serviceWorker.controller) {
        const waited = new Promise((resolve) => setTimeout(resolve, LONGEST_WAIT));
        await Promise.race([refreshCopy().catch(() => undefined), waited]);
      }
      location.assign(address);
    };
  },
});
