import { inject } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { Accounts, ADD_ACCOUNT } from './accounts';
import { homeOf, type Role, SessionStore, type Stage } from './session';

export const signedOut: CanActivateFn = async (_, { url }) => {
  const router = inject(Router);
  const store = inject(SessionStore);
  const accounts = inject(Accounts);
  const isEntrance = url.startsWith('/login') && !url.startsWith('/login/code');
  let session = await store.load();
  if (accounts.cameFrom() !== null && session) {
    if (session.stage !== 'active' && isEntrance) {
      await store.abandon();
      session = store.current();
    }
    if (session?.stage === 'active') return isEntrance ? router.parseUrl(ADD_ACCOUNT) : true;
  }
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
  return async (_, { url }) => {
    const router = inject(Router);
    const accounts = inject(Accounts);
    const session = await inject(SessionStore).load();
    const allowed = session?.stage === stage && (!role || session.user.role === role);
    if (allowed) return true;
    const isOfAnother =
      session?.stage === 'active' && accounts.others().some((other) => other.role === role);
    return isOfAnother
      ? router.createUrlTree(['/other-account'], { queryParams: { to: url } })
      : router.parseUrl(homeOf(session));
  };
}

/** Both roles have the same pages, so the alerts of one say in the address whose they are. */
export const withoutPrefix =
  (prefix: string): CanActivateFn =>
  (_, { url }) =>
    inject(Router).parseUrl(url.slice(prefix.length));
