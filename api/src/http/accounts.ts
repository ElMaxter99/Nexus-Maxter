import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { recordActivity } from '../audit/activity';
import { closeSession, endSession, findSession, type Session } from '../auth/sessions';
import type { Services } from '../services';
import { describeClient, forgetCookie, keepCookie, sessionToken } from './session';

const COOKIE = '__Host-nexus-others';
const SEPARATOR = '.';
const MAX_OTHERS = 9;

type OpenAccount = { token: string; session: Session };

const active = (account: OpenAccount | undefined) =>
  account?.session.stage === 'active' ? [account] : [];

async function findAccount(services: Services, token: string): Promise<OpenAccount | undefined> {
  const session = token ? await findSession(services, token) : undefined;
  return session && { token, session };
}

const currentAccount = (services: Services, context: Context) =>
  findAccount(services, sessionToken(context) ?? '');

/** The rest of the accounts signed in on this browser, starting with the last one used. */
async function otherAccounts(services: Services, context: Context) {
  const tokens = (getCookie(context, COOKIE) ?? '').split(SEPARATOR).slice(0, MAX_OTHERS);
  const accounts = await Promise.all(tokens.map((token) => findAccount(services, token)));
  return accounts.flatMap(active);
}

function keepOthers(context: Context, accounts: OpenAccount[]) {
  const kept = accounts.slice(0, MAX_OTHERS);
  if (kept.length === 0) return deleteCookie(context, COOKIE, { path: '/', secure: true });
  setCookie(context, COOKIE, kept.map(({ token }) => token).join(SEPARATOR), {
    path: '/',
    secure: true,
    httpOnly: true,
    sameSite: 'Lax',
    expires: new Date(Math.max(...kept.map(({ session }) => session.expiresAt.getTime()))),
  });
}

/** Signing in with another account keeps the one that was open; repeating one replaces it.
 * Returns the sessions replaced. */
export async function makeRoomFor(services: Services, context: Context, userId: string) {
  const [current, others] = await Promise.all([
    currentAccount(services, context),
    otherAccounts(services, context),
  ]);
  const accounts = [...active(current), ...others];
  if (accounts.length === 0) return [];
  const isRepeated = ({ session }: OpenAccount) => session.userId === userId;
  const replaced = accounts.filter(isRepeated).map(({ session }) => session);
  for (const session of replaced) {
    await endSession(services, session.userId, session.id);
  }
  keepOthers(
    context,
    accounts.filter((account) => !isRepeated(account)),
  );
  return replaced.map(({ id }) => id);
}

/** The session of this browser or, when it is over, the one of the last account used. */
export async function resumeSession(services: Services, context: Context) {
  const current = await currentAccount(services, context);
  if (current) return current.session;
  const [next, ...others] = await otherAccounts(services, context);
  if (!next) return undefined;
  keepCookie(context, next.token, next.session.expiresAt);
  keepOthers(context, others);
  return next.session;
}

export async function listAccounts(services: Services, context: Context) {
  const [current, others] = await Promise.all([
    currentAccount(services, context),
    otherAccounts(services, context),
  ]);
  return [...active(current), ...others].map(({ session }) => session.user);
}

export async function switchAccount(services: Services, context: Context, username: string) {
  const [current, others] = await Promise.all([
    currentAccount(services, context),
    otherAccounts(services, context),
  ]);
  const [open] = active(current);
  if (open?.session.user.username === username) return open.session;
  const next = others.find(({ session }) => session.user.username === username);
  if (!next) return undefined;
  const rest = others.filter((account) => account !== next);
  if (current && !open) {
    await closeSession(services, current.session.userId, current.session.id);
  }
  keepCookie(context, next.token, next.session.expiresAt);
  keepOthers(context, [...active(current), ...rest]);
  return next.session;
}

export async function removeAccount(services: Services, context: Context, username: string) {
  const others = await otherAccounts(services, context);
  const removed = others.filter(({ session }) => session.user.username === username);
  for (const { session } of removed) await signOut(services, context, session);
  keepOthers(
    context,
    others.filter((account) => !removed.includes(account)),
  );
}

export async function leaveAccount(services: Services, context: Context) {
  const current = await currentAccount(services, context);
  if (current) await signOut(services, context, current.session);
  forgetCookie(context);
}

export async function leaveAllAccounts(services: Services, context: Context) {
  for (const { session } of await otherAccounts(services, context)) {
    await signOut(services, context, session);
  }
  keepOthers(context, []);
  await leaveAccount(services, context);
}

async function signOut(services: Services, context: Context, session: Session) {
  await closeSession(services, session.userId, session.id);
  if (session.stage !== 'active') return;
  await recordActivity(
    services,
    { userId: session.userId, ...describeClient(services, context) },
    { action: 'signOut', summary: 'Ha salido' },
  );
}
