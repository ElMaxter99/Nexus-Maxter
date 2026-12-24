import { inject } from '@angular/core';
import { Api, ApiProblem } from '../core/api';
import { SessionStore } from '../core/session';
import type { Operation } from './deployment';
import { poll } from './poll';

const FOLLOW_EVERY = 3_000;

/** Waits for an operation that is no longer on screen, to refresh what it changes when it ends. */
export function createFollower(ended: () => void) {
  const api = inject(Api);
  const session = inject(SessionStore);
  let followed: string | undefined;

  const read = async () => {
    try {
      const { status } = await api.get<Operation>(`/operations/${followed}`);
      if (status === 'running') return;
    } catch (error) {
      if (!(error instanceof ApiProblem) || error.code !== 'signedOut') return;
      followed = undefined;
      return session.forget();
    }
    followed = undefined;
    ended();
  };
  const watch = poll(read, () => (followed ? FOLLOW_EVERY : null));
  return (operationId: string | undefined) => {
    followed = operationId;
    watch();
  };
}
