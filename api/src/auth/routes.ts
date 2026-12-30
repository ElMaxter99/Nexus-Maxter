import { type Context, Hono } from 'hono';
import { z } from 'zod';
import { recordActivity } from '../audit/activity';
import {
  leaveAccount,
  leaveAllAccounts,
  listAccounts,
  removeAccount,
  resumeSession,
  switchAccount,
} from '../http/accounts';
import { Problem } from '../http/problem';
import {
  accessSecret,
  digits,
  identifier,
  newPassword,
  passkeyAnswer,
  proof,
  readBody,
  secondFactorAnswer,
} from '../http/request';
import {
  advanceSession,
  describeClient,
  describeVisitor,
  forgetCookie,
  recordAction,
  requireStage,
  type SessionVariables,
  startSession,
} from '../http/session';
import { purgeLinks } from '../links/links';
import type { Services } from '../services';
import { countAttempt, guess, limits, purgeAttempts } from './attempts';
import { addressRange } from './client';
import { type CodePurpose, consumeCode, mailCode, purgeCodes } from './codes';
import { finishPasskeyAccess, startPasskeyAccess } from './passkeys';
import { matchesPassword, passwordChallenge, savePassword } from './passwords';
import {
  cancelPhoneAccess,
  checkPhoneAccess,
  purgePhoneAccess,
  startPhoneAccess,
} from './phone-access';
import {
  activateApp,
  availableMethods,
  checkSecondFactor,
  startApp,
  useEmail,
} from './second-factor';
import {
  closeSessions,
  type FirstFactor,
  purgeSessions,
  type Session,
  stageAfterFirstFactor,
  stageAfterSecondFactor,
} from './sessions';
import { findAccount, findUser, hasPassword, normalize, type User } from './users';

export const appActivated = {
  action: 'secondFactor',
  summary: 'Segundo factor con app activado',
} as const;
export const emailChosen = {
  action: 'secondFactor',
  summary: 'Segundo factor por correo activado',
} as const;

export function authRoutes(services: Services) {
  const { database } = services;
  const routes = new Hono<SessionVariables>();
  const addressOf = (context: Context) => services.clientOf(context).address;

  async function signIn(context: Context, user: User, firstFactor: FirstFactor) {
    if (user.status === 'disabled') {
      await recordActivity(
        services,
        { userId: user.id, ...describeClient(services, context) },
        { action: 'signIn', summary: 'Entrada con la cuenta suspendida', failed: true },
      );
      throw new Problem('accountSuspended');
    }
    const stage = await stageAfterFirstFactor(services, user, firstFactor);
    await startSession(services, context, user.id, stage, firstFactor);
    services.runInBackground(context, purgeExpired(services));
    return context.json({ stage });
  }

  const limitPasskeys = (context: Context) =>
    countAttempt(
      services,
      `passkey:${addressRange(addressOf(context))}`,
      limits.passkeyFromAddress,
    );

  async function requestCode(context: Context, purpose: CodePurpose) {
    const body = await readBody(context, z.object({ identifier }));
    const range = addressRange(addressOf(context));
    await countAttempt(services, `mail:${range}`, limits.mailFromAddress);
    const client = describeClient(services, context);
    const send = async () => {
      const found = await findUser(database, body.identifier);
      if (found) await mailCode(services, found.user, purpose, client);
    };
    services.runInBackground(context, send());
    return context.body(null, 202);
  }

  async function redeemCode(context: Context, purpose: CodePurpose) {
    const body = await readBody(context, z.object({ identifier, code: digits }));
    const found = await findUser(database, body.identifier);
    const account = found?.user.id ?? normalize(body.identifier);
    return guess(
      services,
      {
        account,
        userId: found?.user.id,
        kind: 'code',
        visitor: describeVisitor(services, context),
      },
      'invalidCode',
      async () =>
        (await consumeCode(services, found?.user.id ?? '', purpose, body.code)) && found?.user,
    );
  }

  routes.post('/password/challenge', async (context) => {
    const body = await readBody(context, z.object({ identifier }));
    return context.json(await passwordChallenge(services, body.identifier));
  });

  routes.post('/password/login', async (context) => {
    const body = await readBody(context, z.object({ identifier, proof }));
    const found = await findAccount(database, body.identifier);
    const user = await guess(
      services,
      {
        account: found?.user.id ?? normalize(body.identifier),
        userId: found?.user.id,
        kind: 'password',
        visitor: describeVisitor(services, context),
      },
      'invalidCredentials',
      async () => (await matchesPassword(services, found?.password, body.proof)) && found?.user,
    );
    return signIn(context, user, 'password');
  });

  routes.post('/passkey/options', async (context) => {
    await limitPasskeys(context);
    return context.json(await startPasskeyAccess(services));
  });

  routes.post('/passkey/login', async (context) => {
    await limitPasskeys(context);
    const answer = await readBody(context, passkeyAnswer);
    return signIn(context, await finishPasskeyAccess(services, answer), 'passkey');
  });

  routes.post('/phone', async (context) => {
    const address = addressOf(context);
    await countAttempt(services, `phone:${addressRange(address)}`, limits.phoneAccessFromAddress);
    const client = describeClient(services, context);
    services.runInBackground(context, purgePhoneAccess(services));
    return context.json(await startPhoneAccess(services, client, address), 201);
  });

  routes.post('/phone/status', async (context) => {
    const { secret } = await readBody(context, accessSecret);
    const { user, ...progress } = await checkPhoneAccess(services, secret);
    if (!user) return context.json(progress);
    const stage = await stageAfterFirstFactor(services, user, 'phone');
    await startSession(services, context, user.id, stage, 'phone');
    return context.json({ ...progress, stage });
  });

  routes.post('/phone/cancel', async (context) => {
    const { secret } = await readBody(context, accessSecret);
    await cancelPhoneAccess(services, secret);
    return context.body(null, 204);
  });

  routes.post('/code/request', (context) => requestCode(context, 'access'));

  routes.post('/code/login', async (context) =>
    signIn(context, await redeemCode(context, 'access'), 'emailCode'),
  );

  routes.post('/recovery/request', (context) => requestCode(context, 'recovery'));

  routes.post('/recovery/verify', async (context) => {
    const user = await redeemCode(context, 'recovery');
    await startSession(services, context, user.id, 'newPassword', 'emailCode');
    return context.json({ stage: 'newPassword' });
  });

  routes.get('/session', async (context) => {
    const session = await resumeSession(services, context);
    if (!session) throw new Problem('signedOut');
    return context.json(await describeSession(services, session));
  });

  routes.delete('/session', async (context) => {
    await leaveAccount(services, context);
    return context.body(null, 204);
  });

  routes.get('/accounts', async (context) => {
    const accounts = await listAccounts(services, context);
    return context.json(accounts.map(({ username, email, role }) => ({ username, email, role })));
  });

  routes.post('/accounts/switch', async (context) => {
    const { username } = await readBody(context, z.object({ username: identifier }));
    if (!(await switchAccount(services, context, username))) throw new Problem('notFound');
    return context.body(null, 204);
  });

  routes.delete('/accounts/:username', async (context) => {
    await removeAccount(services, context, context.req.param('username'));
    return context.body(null, 204);
  });

  routes.delete('/accounts', async (context) => {
    await leaveAllAccounts(services, context);
    return context.body(null, 204);
  });

  routes.post('/second-factor/email', requireStage(services, 'secondFactor'), async (context) => {
    const session = context.get('session');
    if (!(await availableMethods(services, session)).includes('email')) {
      throw new Problem('forbidden');
    }
    await mailCode(services, session.user, 'secondFactor', describeClient(services, context));
    return context.body(null, 202);
  });

  routes.post('/second-factor', requireStage(services, 'secondFactor'), async (context) => {
    const session = context.get('session');
    const answer = await readBody(context, secondFactorAnswer);
    await checkSecondFactor(services, session, answer, describeVisitor(services, context));
    const stage = await stageAfterSecondFactor(database, session.user);
    await advanceSession(services, context, session, stage);
    return context.json({ stage });
  });

  const choosesPassword = requireStage(services, 'setup', 'newPassword', 'changePassword');

  routes.put('/password', choosesPassword, async (context) => {
    const session = context.get('session');
    const password = await readBody(context, newPassword);
    if (session.stage === 'newPassword') {
      await savePassword(services, session.userId, password, { resetByEmail: true });
      await closeSessions(services, session.userId);
      await recordAction(services, context, {
        action: 'password',
        summary: 'Contraseña restablecida',
      });
      forgetCookie(context);
      return context.body(null, 204);
    }
    if (session.stage === 'changePassword') {
      await savePassword(services, session.userId, password, { resetByEmail: false });
      await closeSessions(services, session.userId, session.id);
      await recordAction(services, context, { action: 'password', summary: 'Contraseña cambiada' });
      await advanceSession(services, context, session, 'active');
      return context.json({ stage: 'active' });
    }
    if (await hasPassword(database, session.userId)) throw new Problem('alreadyDone');
    await savePassword(services, session.userId, password, { resetByEmail: false });
    await recordAction(services, context, { action: 'password', summary: 'Contraseña creada' });
    return context.json({ stage: await continueSetup(context, session) });
  });

  routes.post('/setup/app', requireStage(services, 'setup'), async (context) => {
    const { user } = context.get('session');
    if (user.secondFactor) throw new Problem('alreadyDone');
    return context.json(await startApp(services, user));
  });

  routes.post('/setup/app/activate', requireStage(services, 'setup'), async (context) => {
    const session = context.get('session');
    if (session.user.secondFactor) throw new Problem('alreadyDone');
    const { code } = await readBody(context, z.object({ code: digits }));
    const recoveryCodes = await activateApp(services, session.userId, code);
    if (!recoveryCodes) throw new Problem('invalidCode');
    await recordAction(services, context, appActivated);
    return context.json({ recoveryCodes, stage: await continueSetup(context, session) });
  });

  routes.post('/setup/email', requireStage(services, 'setup'), async (context) => {
    const session = context.get('session');
    if (session.user.secondFactor) throw new Problem('alreadyDone');
    await useEmail(services, session.user);
    await recordAction(services, context, emailChosen);
    return context.json({ stage: await continueSetup(context, session) });
  });

  async function continueSetup(context: Context, session: Session) {
    const refreshed = await findUser(database, session.user.username);
    if (!refreshed) throw new Problem('signedOut');
    const stage = await stageAfterSecondFactor(database, refreshed.user);
    if (stage !== 'setup') await advanceSession(services, context, session, stage);
    return stage;
  }

  return routes;
}

async function describeSession(services: Services, session: Session) {
  const { username, email, role, secondFactor, emailVerifiedAt } = session.user;
  return {
    stage: session.stage,
    user: { username, email, role },
    ...(session.stage === 'secondFactor' && {
      methods: await availableMethods(services, session),
    }),
    ...(session.stage === 'setup' && {
      missing: {
        password: !(await hasPassword(services.database, session.userId)),
        secondFactor: !secondFactor,
      },
      emailVerified: emailVerifiedAt !== null,
    }),
  };
}

async function purgeExpired(services: Services) {
  await purgeAttempts(services);
  await purgeCodes(services);
  await purgeSessions(services);
  await purgeLinks(services);
}
