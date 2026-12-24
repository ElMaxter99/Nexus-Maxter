import { Injectable, inject, signal } from '@angular/core';
import { ApiProblem } from './api';
import { SessionStore } from './session';

@Injectable({ providedIn: 'root' })
export class Confirmation {
  private readonly session = inject(SessionStore);
  private settle?: (confirmed: boolean) => void;

  readonly open = signal(false);

  /** Runs an action, asking for the second factor and retrying once when it is required. */
  async guard<Result>(action: () => Promise<Result>): Promise<Result | Cancelled> {
    try {
      return await action();
    } catch (error) {
      if (!(error instanceof ApiProblem)) throw error;
      if (error.code === 'signedOut') {
        await this.session.forget();
        return cancelled;
      }
      if (error.code !== 'confirmationRequired') throw error;
    }
    return (await this.ask()) ? action() : cancelled;
  }

  finish(confirmed: boolean) {
    this.open.set(false);
    this.settle?.(confirmed);
  }

  private ask() {
    this.open.set(true);
    return new Promise<boolean>((resolve) => {
      this.settle = resolve;
    });
  }
}

export const cancelled = Symbol('cancelled');
export type Cancelled = typeof cancelled;
