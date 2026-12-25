import { inject } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { homeOf, type Role, SessionStore, type Stage } from './session';

export const signedOut: CanActivateFn = async () => {
  const router = inject(Router);
  const session = await inject(SessionStore).load();
  return session?.stage === 'active' || session?.stage === 'setup'
    ? router.parseUrl(homeOf(session))
    : true;
};

export const goHome: CanActivateFn = async () => {
  const router = inject(Router);
  return router.parseUrl(homeOf(await inject(SessionStore).load()));
};

/** Without a session, signs in first and comes back afterwards. */
export const signedInFirst: CanActivateFn = async (_, { url }) => {
  const router = inject(Router);
  const store = inject(SessionStore);
  const session = await store.load();
  const allowed = session?.stage === 'active';
  store.resumeAt.set(allowed ? null : url);
  return allowed || router.parseUrl(homeOf(session));
};

export function inStage(stage: Stage, role?: Role): CanActivateFn {
  return async () => {
    const router = inject(Router);
    const session = await inject(SessionStore).load();
    const allowed = session?.stage === stage && (!role || session.user.role === role);
    return allowed || router.parseUrl(homeOf(session));
  };
}
