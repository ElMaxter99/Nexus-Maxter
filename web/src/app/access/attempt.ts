import { computed, inject, signal } from '@angular/core';
import { ApiProblem } from '../core/api';
import { Countdown } from '../core/countdown';
import { rememberFocus } from '../core/focus';
import { SessionStore } from '../core/session';
import { problemText } from '../core/text';

/** State of a form that checks a secret: busy, wrong, locked out or unreachable. */
export class Attempt {
  private readonly session = inject(SessionStore);
  private readonly lock = new Countdown();
  private readonly failure = signal<unknown>(undefined);

  private service: string | undefined;

  readonly busy = signal(false);
  readonly locked = this.lock.running;

  readonly codeError = computed(() => {
    const failure = this.failure();
    return failure instanceof ApiProblem && failure.code === 'invalidCode'
      ? problemText(failure)
      : undefined;
  });

  readonly notice = computed(() => {
    if (this.locked())
      return {
        kind: 'wait' as const,
        text: `Demasiados intentos. Espera ${this.lock.text()}`,
        icon: undefined,
      };
    const failure = this.failure();
    if (!failure || this.codeError() || isLock(failure)) return undefined;
    const kind = isDismissal(failure) ? ('plain' as const) : ('bad' as const);
    return { kind, text: problemText(failure, this.service), icon: iconOf(failure) };
  });

  clear() {
    this.failure.set(undefined);
  }

  async run(action: () => Promise<unknown>, service?: string): Promise<boolean> {
    if (this.busy() || this.locked()) return false;
    this.clear();
    this.service = service;
    this.busy.set(true);
    const restoreFocus = rememberFocus();
    try {
      await action();
      return true;
    } catch (error) {
      if (error instanceof ApiProblem && error.code === 'signedOut') {
        await this.session.forget();
        return false;
      }
      if (isLock(error)) this.lock.start(error.details.retryAfterSeconds ?? 60);
      this.failure.set(error);
      return false;
    } finally {
      this.busy.set(false);
      restoreFocus();
    }
  }
}

function isLock(error: unknown): error is ApiProblem {
  return error instanceof ApiProblem && error.code === 'tooManyAttempts';
}

function iconOf(error: unknown) {
  return error instanceof ApiProblem && error.code === 'accountSuspended'
    ? ('pause' as const)
    : undefined;
}

function isDismissal(error: unknown) {
  return error instanceof ApiProblem && error.code === 'passkeyDismissed';
}
