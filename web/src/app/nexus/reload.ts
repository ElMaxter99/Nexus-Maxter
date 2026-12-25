import { InjectionToken, inject } from '@angular/core';
import { SwUpdate } from '@angular/service-worker';

/** The page still open, and its copy in the browser, belong to the version just replaced. */
export const goAfterDeploying = new InjectionToken('goAfterDeploying', {
  factory: () => {
    const worker = inject(SwUpdate);
    return async (address: string) => {
      if (worker.isEnabled && (await worker.checkForUpdate().catch(() => false))) {
        await worker.activateUpdate().catch(() => false);
      }
      location.assign(address);
    };
  },
});
