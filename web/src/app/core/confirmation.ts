import { Injectable, inject, signal } from '@angular/core';
import { Api, ApiProblem, type Identity } from './api';
import { SessionStore } from './session';

export type Purpose = { action: string; facts: { label: string; value: string }[] };

@Injectable({ providedIn: 'root' })
export class Confirmation {
  private readonly api = inject(Api);
  private readonly session = inject(SessionStore);
  private settle?: (confirmed: boolean) => void;
  private send: ((identity: Identity) => Promise<void>) | undefined;
  private sending: Promise<void> | undefined;

  readonly open = signal(false);
  readonly purpose = signal<Purpose | undefined>(undefined);

  /** Runs an action, asking for the second factor and retrying once when it is required. */
  async guard<Result>(action: () => Promise<Result>): Promise<Result | Cancelled> {
    const first = await this.attempt(action);
    if (first !== unconfirmed) return first;
    return (await this.ask()) ? action() : cancelled;
  }

  /** Like guard, but the answer goes with the action, so that it starts even if the app is closed. */
  async launch<Result>(
    action: (identity?: Identity) => Promise<Result>,
  ): Promise<Result | Cancelled> {
    const first = await this.attempt(action);
    if (first !== unconfirmed) return first;
    const launched: Promise<Result>[] = [];
    this.send = async (identity) => {
      const sent = action(identity);
      try {
        await sent;
      } catch (error) {
        if (isRefused(error)) throw error;
      }
      launched.push(sent);
    };
    await this.ask();
    // Dismissing the dialog does not stop what has already been sent.
    await this.sending?.catch(() => {});
    this.send = undefined;
    this.sending = undefined;
    return launched[0] ?? cancelled;
  }

  /** Asks who it is although it was asked a moment ago, telling what it is for. */
  async require<Result>(
    purpose: Purpose,
    action: () => Promise<Result>,
  ): Promise<Result | Cancelled> {
    return (await this.ask(purpose)) ? action() : cancelled;
  }

  /** Fails only when the answer is not accepted. What happens to the action is for whoever asked. */
  answer(identity: Identity): Promise<void> {
    if (this.send) {
      this.sending = this.send(identity);
      return this.sending;
    }
    return identity.method === 'passkey'
      ? this.api.post('/account/confirmation/passkey', identity.answer)
      : this.api.post('/account/confirmation', identity);
  }

  finish(confirmed: boolean) {
    this.open.set(false);
    this.settle?.(confirmed);
  }

  private async attempt<Result>(action: () => Promise<Result>) {
    try {
      return await action();
    } catch (error) {
      if (!(error instanceof ApiProblem)) throw error;
      if (error.code === 'signedOut') {
        await this.session.forget();
        return cancelled;
      }
      if (error.code !== 'confirmationRequired') throw error;
      return unconfirmed;
    }
  }

  private ask(purpose?: Purpose) {
    this.purpose.set(purpose);
    this.open.set(true);
    return new Promise<boolean>((resolve) => {
      this.settle = resolve;
    });
  }
}

const isRefused = (error: unknown) =>
  error instanceof ApiProblem &&
  (error.code === 'signedOut' || error.details.reason === 'identity');

const unconfirmed = Symbol('unconfirmed');
export const cancelled = Symbol('cancelled');
export type Cancelled = typeof cancelled;
