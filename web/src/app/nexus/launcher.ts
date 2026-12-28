import { inject, signal } from '@angular/core';
import type { Identity } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { Toasts } from '../core/toasts';
import { nexusProblem } from './nexus';

/** Does one thing at a time, asking who it is when it has to and telling what went wrong. */
export function createLauncher<Name extends string>(failed: () => void) {
  const confirmation = inject(Confirmation);
  const toasts = inject(Toasts);
  const busy = signal<Name | false>(false);

  async function launch(name: Name, act: (identity?: Identity) => Promise<void>) {
    if (busy()) return;
    busy.set(name);
    try {
      if ((await confirmation.launch(act)) === cancelled) return;
    } catch (error) {
      toasts.show(nexusProblem(error), 'bad');
      failed();
    } finally {
      busy.set(false);
    }
  }
  return { busy: busy.asReadonly(), launch };
}
