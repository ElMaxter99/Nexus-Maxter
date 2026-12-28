import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';
import { tellSignIn } from '../alerts/admins';
import { type ActivityEntry, recordActivity } from '../audit/activity';
import { deviceName } from '../auth/client';
import {
  closeSession,
  type FirstFactor,
  findSession,
  isRecent,
  openSession,
  type Session,
  type Stage,
} from '../auth/sessions';
import { moveDevices } from '../push/devices';
import type { Services } from '../services';
import { makeRoomFor } from './accounts';
import { Problem } from './problem';

export type SessionVariables = { Variables: { session: Session } };

const COOKIE = '__Host-nexus';

export const sessionToken = (context: Context) => getCookie(context, COOKIE);

export function currentSession(services: Services, context: Context) {
  const token = sessionToken(context);
  return token ? findSession(services, token) : undefined;
}

export const requireStage = (services: Services, ...stages: Stage[]) =>
  createMiddleware<SessionVariables>(async (context, next) => {
    const session = await currentSession(services, context);
    if (!session) throw new Problem('signedOut');
    if (!stages.includes(session.stage)) throw new Problem('forbidden');
    context.set('session', session);
    await next();
  });

export const requireRole = (role: Session['user']['role']) =>
  createMiddleware<SessionVariables>(async (context, next) => {
    if (context.get('session').user.role !== role) throw new Problem('forbidden');
    await next();
  });

export const requireRecentIdentity = (services: Services) =>
  createMiddleware<SessionVariables>(async (context, next) => {
    if (!isRecent(services, context.get('session'))) throw new Problem('confirmationRequired');
    await next();
  });

export async function startSession(
  services: Services,
  context: Context,
  userId: string,
  stage: Stage,
  firstFactor: FirstFactor,
) {
  const client = describeClient(services, context);
  const replaced = await makeRoomFor(services, context, userId);
  const { id, token, expiresAt } = await openSession(services, userId, stage, firstFactor, client);
  if (stage === 'active') {
    if (replaced.length > 0) await moveDevices(services, replaced, id);
    await recordActivity(
      services,
      { userId, ...client },
      { action: 'signIn', summary: 'Ha entrado' },
    );
    await tellSignIn(services, userId, client).catch(console.error);
  }
  keepCookie(context, token, expiresAt);
}

export function keepCookie(context: Context, token: string, expires: Date) {
  setCookie(context, COOKIE, token, {
    path: '/',
    secure: true,
    httpOnly: true,
    sameSite: 'Lax',
    expires,
  });
}

export async function advanceSession(
  services: Services,
  context: Context,
  session: Session,
  stage: Stage,
) {
  await startSession(services, context, session.userId, stage, session.firstFactor);
  await closeSession(services, session.userId, session.id);
}

export function forgetCookie(context: Context) {
  deleteCookie(context, COOKIE, { path: '/', secure: true });
}

export function describeClient(services: Services, context: Context) {
  return {
    device: deviceName(context.req.header('user-agent') ?? ''),
    place: services.clientOf(context).place,
  };
}

export function describeVisitor(services: Services, context: Context) {
  return {
    ...describeClient(services, context),
    address: services.clientOf(context).address,
  };
}

export const actorOf = (services: Services, context: Context<SessionVariables>) => ({
  userId: context.get('session').userId,
  ...describeClient(services, context),
});

export const recordAction = (
  services: Services,
  context: Context<SessionVariables>,
  entry: ActivityEntry,
) => recordActivity(services, actorOf(services, context), entry);
