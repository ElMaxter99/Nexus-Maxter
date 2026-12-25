import { and, count, eq, isNull, lt } from 'drizzle-orm';
import { authenticatorApps, passwords, recoveryCodes, users } from '../db/schema';
import { Problem } from '../http/problem';
import {
  authenticatorUri,
  createAuthenticatorSecret,
  matchingStep,
} from '../security/authenticator';
import { randomRecoveryCode } from '../security/random';
import type { Services } from '../services';
import { guess, type Visitor } from './attempts';
import { consumeCode } from './codes';
import { findPassword } from './passwords';
import type { Session } from './sessions';
import type { User } from './users';

export type Method = 'app' | 'email' | 'recovery';

const RECOVERY_CODES = 8;

export async function availableMethods(services: Services, session: Session): Promise<Method[]> {
  const { email, secondFactor } = session.user;
  if (secondFactor !== 'app') return email ? ['email'] : [];
  if (!email) return ['app', 'recovery'];
  const password = await findPassword(services, session.user.id);
  const mailboxAlreadyUsed = session.firstFactor === 'emailCode' || password?.resetByEmail;
  return mailboxAlreadyUsed ? ['app', 'recovery'] : ['app', 'email', 'recovery'];
}

export async function checkSecondFactor(
  services: Services,
  session: Session,
  { method, code }: { method: Method; code: string },
  visitor: Visitor,
) {
  if (!(await availableMethods(services, session)).includes(method)) throw new Problem('forbidden');
  await guess(
    services,
    { account: session.userId, userId: session.userId, kind: 'secondFactor', visitor },
    'invalidCode',
    () => verifySecondFactor(services, session.userId, method, code),
  );
}

async function verifySecondFactor(
  services: Services,
  userId: string,
  method: Method,
  code: string,
): Promise<boolean> {
  if (method === 'email') return consumeCode(services, userId, 'secondFactor', code);
  const valid =
    method === 'app'
      ? await consumeAppCode(services, userId, code)
      : await consumeRecoveryCode(services, userId, code);
  if (valid) {
    await services.database
      .update(passwords)
      .set({ resetByEmail: false })
      .where(eq(passwords.userId, userId));
  }
  return valid;
}

export async function startApp({ database, cipher }: Services, user: User) {
  const secret = createAuthenticatorSecret();
  const pendingSecret = await cipher.encrypt(secret, { userId: user.id, use: 'authenticatorApp' });
  await database
    .insert(authenticatorApps)
    .values({ userId: user.id, pendingSecret })
    .onConflictDoUpdate({ target: authenticatorApps.userId, set: { pendingSecret } });
  return { secret, uri: authenticatorUri(secret, user.username) };
}

export async function activateApp(services: Services, userId: string, code: string) {
  const { database, cipher, now } = services;
  const app = await findApp(services, userId);
  if (!app?.pendingSecret) throw new Problem('notFound');
  const secret = await cipher.open(app.pendingSecret, { userId, use: 'authenticatorApp' });
  if (!secret) throw new Problem('notFound');
  const step = await matchingStep(secret, code, now());
  if (step === null) return null;
  await database
    .update(authenticatorApps)
    .set({ encryptedSecret: app.pendingSecret, pendingSecret: null, lastUsedStep: step })
    .where(eq(authenticatorApps.userId, userId));
  const codes = await replaceRecoveryCodes(services, userId);
  await database.update(users).set({ secondFactor: 'app' }).where(eq(users.id, userId));
  return codes;
}

export async function useEmail({ database }: Services, user: User) {
  if (user.role === 'superadmin') throw new Problem('forbidden');
  if (!user.emailVerifiedAt) throw new Problem('emailNotVerified');
  await removeSecondFactor(database, user.id);
  await database.update(users).set({ secondFactor: 'email' }).where(eq(users.id, user.id));
}

export async function removeSecondFactor(database: Services['database'], userId: string) {
  await database.update(users).set({ secondFactor: null }).where(eq(users.id, userId));
  await database.delete(authenticatorApps).where(eq(authenticatorApps.userId, userId));
  await database.delete(recoveryCodes).where(eq(recoveryCodes.userId, userId));
}

export async function replaceRecoveryCodes({ database, hasher }: Services, userId: string) {
  const codes = Array.from({ length: RECOVERY_CODES }, randomRecoveryCode);
  const rows = await Promise.all(
    codes.map(async (code) => ({ userId, codeHash: await hasher.hash('recovery', userId, code) })),
  );
  await database.delete(recoveryCodes).where(eq(recoveryCodes.userId, userId));
  await database.insert(recoveryCodes).values(rows);
  return codes;
}

export async function countRecoveryCodes({ database }: Services, userId: string) {
  const [row] = await database
    .select({ left: count() })
    .from(recoveryCodes)
    .where(and(eq(recoveryCodes.userId, userId), isNull(recoveryCodes.usedAt)));
  return row?.left ?? 0;
}

async function consumeAppCode(services: Services, userId: string, code: string) {
  const app = await findApp(services, userId);
  if (!app?.encryptedSecret) return false;
  const context = { userId, use: 'authenticatorApp' } as const;
  const secret = await services.cipher.open(app.encryptedSecret, context);
  if (!secret) return false;
  const step = await matchingStep(secret, code, services.now());
  if (step === null) return false;
  const used = await services.database
    .update(authenticatorApps)
    .set({ lastUsedStep: step })
    .where(and(eq(authenticatorApps.userId, userId), lt(authenticatorApps.lastUsedStep, step)))
    .returning();
  return used.length > 0;
}

async function consumeRecoveryCode(
  { database, hasher, now }: Services,
  userId: string,
  code: string,
) {
  const used = await database
    .update(recoveryCodes)
    .set({ usedAt: now() })
    .where(
      and(
        eq(recoveryCodes.userId, userId),
        eq(recoveryCodes.codeHash, await hasher.hash('recovery', userId, code)),
        isNull(recoveryCodes.usedAt),
      ),
    )
    .returning();
  return used.length > 0;
}

async function findApp({ database }: Services, userId: string) {
  const [app] = await database
    .select()
    .from(authenticatorApps)
    .where(eq(authenticatorApps.userId, userId));
  return app;
}
