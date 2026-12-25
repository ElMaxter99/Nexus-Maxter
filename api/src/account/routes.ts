import { Hono } from 'hono';
import { z } from 'zod';
import { guess, type Visitor } from '../auth/attempts';
import { mailCode } from '../auth/codes';
import {
  countPasskeys,
  finishPasskeyConfirmation,
  finishPasskeyRegistration,
  listPasskeys,
  removePasskey,
  renamePasskey,
  startPasskeyConfirmation,
  startPasskeyRegistration,
} from '../auth/passkeys';
import { findPassword, matchesPassword, savePassword } from '../auth/passwords';
import { approvePhoneAccess, rejectPhoneAccess, scanPhoneAccess } from '../auth/phone-access';
import { appActivated, emailChosen } from '../auth/routes';
import {
  activateApp,
  availableMethods,
  checkSecondFactor,
  countRecoveryCodes,
  replaceRecoveryCodes,
  startApp,
  useEmail,
} from '../auth/second-factor';
import {
  closeSession,
  closeSessions,
  isRecent,
  listSessions,
  markVerified,
  type Session,
} from '../auth/sessions';
import { Problem } from '../http/problem';
import {
  accessApproval,
  accessCode,
  digits,
  newPasskey,
  newPassword,
  passkeyAnswer,
  passkeyName,
  proof,
  readBody,
  secondFactorAnswer,
  sessionsToClose,
} from '../http/request';
import {
  describeClient,
  describeVisitor,
  recordAction,
  requireStage,
  type SessionVariables,
} from '../http/session';
import type { Services } from '../services';

export function accountRoutes(services: Services) {
  const routes = new Hono<SessionVariables>();
  const checkPassword = async (userId: string, proof: string, visitor: Visitor) => {
    const current = await findPassword(services, userId);
    await guess(
      services,
      { account: userId, userId, kind: 'password', visitor },
      'invalidCredentials',
      () => matchesPassword(services, current, proof),
    );
    return current;
  };
  routes.use(requireStage(services, 'active'));

  routes.get('/', async (context) => {
    const { user, ...session } = context.get('session');
    const [password, recoveryCodesLeft, passkeys] = await Promise.all([
      findPassword(services, user.id),
      countRecoveryCodes(services, user.id),
      countPasskeys(services, user.id),
    ]);
    return context.json({
      username: user.username,
      email: user.email,
      role: user.role,
      secondFactor: user.secondFactor,
      passwordChangedAt: password?.updatedAt ?? null,
      recoveryCodesLeft,
      passkeys,
      recentlyVerified: isRecent(services, { user, ...session }),
      confirmationMethods: await availableMethods(services, { user, ...session }),
    });
  });

  routes.get('/sessions', async (context) => {
    const current = context.get('session');
    const sessions = await listSessions(services, current.userId);
    return context.json(
      sessions.map(({ id, device, place, lastSeenAt }) => ({
        id,
        device,
        place,
        lastSeenAt,
        current: id === current.id,
      })),
    );
  });

  routes.post('/sessions/close', async (context) => {
    const { userId, id } = context.get('session');
    const body = await readBody(context, sessionsToClose);
    if (body.sessionId === id) throw new Problem('invalidRequest');
    if (body.method === 'passkey') {
      await finishPasskeyConfirmation(services, userId, body.answer);
    } else {
      await checkPassword(userId, body.proof, describeVisitor(services, context));
    }
    const closed = body.sessionId
      ? Number(await closeSession(services, userId, body.sessionId))
      : await closeSessions(services, userId, id);
    await recordAction(services, context, {
      action: 'sessions',
      summary: closed === 1 ? '1 sesión cerrada' : `${closed} sesiones cerradas`,
    });
    return context.json({ closed });
  });

  routes.put('/password', async (context) => {
    const { userId, id } = context.get('session');
    const body = await readBody(context, z.object({ currentProof: proof, password: newPassword }));
    const current = await checkPassword(
      userId,
      body.currentProof,
      describeVisitor(services, context),
    );
    await savePassword(services, userId, body.password, {
      resetByEmail: current?.resetByEmail ?? false,
    });
    await closeSessions(services, userId, id);
    await recordAction(services, context, { action: 'password', summary: 'Contraseña cambiada' });
    return context.body(null, 204);
  });

  routes.post('/confirmation/email', async (context) => {
    const session = context.get('session');
    if (!(await availableMethods(services, session)).includes('email')) {
      throw new Problem('forbidden');
    }
    await mailCode(services, session.user, 'secondFactor', describeClient(services, context));
    return context.body(null, 202);
  });

  routes.post('/confirmation', async (context) => {
    const session = context.get('session');
    const answer = await readBody(context, secondFactorAnswer);
    await checkSecondFactor(services, session, answer, describeVisitor(services, context));
    await markVerified(services, session);
    return context.body(null, 204);
  });

  routes.post('/confirmation/passkey/options', async (context) =>
    context.json(await startPasskeyConfirmation(services, context.get('session').userId)),
  );

  routes.post('/confirmation/passkey', async (context) => {
    const session = context.get('session');
    const answer = await readBody(context, passkeyAnswer);
    await finishPasskeyConfirmation(services, session.userId, answer);
    await markVerified(services, session);
    return context.body(null, 204);
  });

  routes.post('/recovery-codes', async (context) => {
    const session = context.get('session');
    requireRecent(services, session);
    if (session.user.secondFactor !== 'app') throw new Problem('forbidden');
    const recoveryCodes = await replaceRecoveryCodes(services, session.userId);
    await recordAction(services, context, {
      action: 'secondFactor',
      summary: 'Códigos de recuperación renovados',
    });
    return context.json({ recoveryCodes });
  });

  routes.post('/second-factor/app', async (context) => {
    const session = context.get('session');
    requireRecent(services, session);
    return context.json(await startApp(services, session.user));
  });

  routes.post('/second-factor/app/activate', async (context) => {
    const session = context.get('session');
    requireRecent(services, session);
    const { code } = await readBody(context, z.object({ code: digits }));
    const recoveryCodes = await activateApp(services, session.userId, code);
    if (!recoveryCodes) throw new Problem('invalidCode');
    await closeSessions(services, session.userId, session.id);
    await recordAction(services, context, appActivated);
    return context.json({ recoveryCodes });
  });

  routes.post('/second-factor/email', async (context) => {
    const session = context.get('session');
    requireRecent(services, session);
    await useEmail(services, session.user);
    await closeSessions(services, session.userId, session.id);
    await recordAction(services, context, emailChosen);
    return context.body(null, 204);
  });

  routes.get('/passkeys', async (context) =>
    context.json(await listPasskeys(services, context.get('session').userId)),
  );

  routes.post('/passkeys/options', async (context) => {
    const session = context.get('session');
    requireRecent(services, session);
    return context.json(await startPasskeyRegistration(services, session.user));
  });

  routes.post('/passkeys', async (context) => {
    const session = context.get('session');
    requireRecent(services, session);
    const answer = await readBody(context, newPasskey);
    const { device } = describeClient(services, context);
    const passkey = await finishPasskeyRegistration(services, session.userId, answer, device);
    await recordAction(services, context, {
      action: 'passkey',
      summary: `Passkey añadida: ${passkey.name}`,
    });
    return context.json(passkey, 201);
  });

  routes.put('/passkeys/:id', async (context) => {
    const { name } = await readBody(context, z.object({ name: passkeyName }));
    await renamePasskey(services, context.get('session').userId, context.req.param('id'), name);
    await recordAction(services, context, {
      action: 'passkey',
      summary: `Passkey renombrada: ${name}`,
    });
    return context.body(null, 204);
  });

  routes.delete('/passkeys/:id', async (context) => {
    const session = context.get('session');
    requireRecent(services, session);
    const { name } = await removePasskey(services, session.userId, context.req.param('id'));
    await recordAction(services, context, {
      action: 'passkey',
      summary: `Passkey eliminada: ${name}`,
    });
    return context.body(null, 204);
  });

  routes.post('/phone-access/scan', async (context) => {
    const { code } = await readBody(context, accessCode);
    const { address } = services.clientOf(context);
    return context.json(await scanPhoneAccess(services, context.get('session').id, code, address));
  });

  routes.post('/phone-access/approve', async (context) => {
    const session = context.get('session');
    requireRecent(services, session);
    const { code, number } = await readBody(context, accessApproval);
    await approvePhoneAccess(services, session.id, code, number);
    return context.body(null, 204);
  });

  routes.post('/phone-access/reject', async (context) => {
    const { code } = await readBody(context, accessCode);
    await rejectPhoneAccess(services, context.get('session').id, code);
    return context.body(null, 204);
  });

  return routes;
}

export function requireRecent(services: Services, session: Session) {
  if (!isRecent(services, session)) throw new Problem('confirmationRequired');
}
