import { DestroyRef, inject, type Signal, signal } from '@angular/core';
import { ApiProblem } from '../core/api';
import { Connection } from '../core/connection';
import { SessionStore } from '../core/session';

export type Loader<Value> = {
  value: Signal<Value | undefined>;
  failure: Signal<unknown>;
  load: () => Promise<void>;
  set: (value: Value) => void;
};

/** Keeps the last value on screen while a newer one is on its way. */
export function createLoader<Value>(read: () => Promise<Value>): Loader<Value> {
  const session = inject(SessionStore);
  const value = signal<Value | undefined>(undefined);
  const failure = signal<unknown>(undefined);
  const load = async () => {
    failure.set(undefined);
    try {
      value.set(await read());
    } catch (error) {
      if (error instanceof ApiProblem && error.code === 'signedOut') await session.forget();
      else failure.set(error);
    }
  };
  const unregister = inject(Connection).register({
    load,
    failed: () => failure() !== undefined,
  });
  inject(DestroyRef).onDestroy(unregister);
  void Promise.resolve().then(load);
  return { value, failure, load, set: (next) => value.set(next) };
}
