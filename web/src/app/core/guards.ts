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

export function inStage(stage: Stage, role?: Role): CanActivateFn {
  return async () => {
    const router = inject(Router);
    const session = await inject(SessionStore).load();
    const allowed = session?.stage === stage && (!role || session.user.role === role);
    return allowed || router.parseUrl(homeOf(session));
  };
}
