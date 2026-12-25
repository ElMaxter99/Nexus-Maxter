import { and, eq, gt, lte } from 'drizzle-orm';
import { type codePurposes, oneTimeCodes, users } from '../db/schema';
import { Problem } from '../http/problem';
import { codeMessage, invitationMessage, type Message, passwordMessage } from '../mail/messages';
import { type Delivery, sendMail } from '../mail/settings';
import { randomDigits } from '../security/random';
import type { Services } from '../services';
import { countAttempt, limits } from './attempts';
import type { User } from './users';

export type CodePurpose = (typeof codePurposes)[number];

export const RESEND_SECONDS = 45;
const CODE_MINUTES = 10;
export const INVITATION_MINUTES = 24 * 60;

export async function createCode(
  { database, hasher, now }: Services,
  userId: string,
  purpose: CodePurpose,
  { minutes, provesEmail }: { minutes: number; provesEmail: boolean },
) {
  const code = randomDigits();
  const createdAt = now();
  const values = {
    codeHash: await hasher.hash('code', userId, purpose, code),
    provesEmail,
    createdAt,
    expiresAt: new Date(createdAt.getTime() + minutes * 60_000),
  };
  await database
    .insert(oneTimeCodes)
    .values({ userId, purpose, ...values })
    .onConflictDoUpdate({ target: [oneTimeCodes.userId, oneTimeCodes.purpose], set: values });
  return { code, expiresAt: values.expiresAt };
}

export async function mailCode(
  services: Services,
  user: User,
  purpose: CodePurpose,
  client: { device: string; place: string | null },
) {
  if (!user.email) return;
  const [current] = await services.database
    .select()
    .from(oneTimeCodes)
    .where(and(eq(oneTimeCodes.userId, user.id), eq(oneTimeCodes.purpose, purpose)));
  const age = services.now().getTime() - (current?.createdAt.getTime() ?? 0);
  if (current?.provesEmail && age < RESEND_SECONDS * 1000) return;
  await countAttempt(services, `mail:${purpose}:${user.id}`, limits.mail);
  await deliver(services, user, 'code', purpose, CODE_MINUTES, (code, expiresAt) =>
    codeMessage({ code, expiresAt, ...client }),
  );
}

export async function mailInvitation(services: Services, user: User) {
  await deliver(services, user, 'invitation', 'access', INVITATION_MINUTES, (code, expiresAt) =>
    invitationMessage({
      code,
      expiresAt,
      username: user.username,
      origin: services.origin,
    }),
  );
}

export async function mailPasswordReset(services: Services, user: User) {
  await deliver(services, user, 'password', 'recovery', INVITATION_MINUTES, (code, expiresAt) =>
    passwordMessage({
      code,
      expiresAt,
      username: user.username,
      origin: services.origin,
    }),
  );
}

export async function consumeCode(
  { database, hasher, now }: Services,
  userId: string,
  purpose: CodePurpose,
  code: string,
): Promise<boolean> {
  const [used] = await database
    .delete(oneTimeCodes)
    .where(
      and(
        eq(oneTimeCodes.userId, userId),
        eq(oneTimeCodes.purpose, purpose),
        eq(oneTimeCodes.codeHash, await hasher.hash('code', userId, purpose, code)),
        gt(oneTimeCodes.expiresAt, now()),
      ),
    )
    .returning();
  if (used?.provesEmail) {
    await database.update(users).set({ emailVerifiedAt: now() }).where(eq(users.id, userId));
  }
  return used !== undefined;
}

export async function purgeCodes({ database, now }: Services) {
  await database.delete(oneTimeCodes).where(lte(oneTimeCodes.expiresAt, now()));
}

async function deliver(
  services: Services,
  user: User,
  kind: Delivery['kind'],
  purpose: CodePurpose,
  minutes: number,
  message: (code: string, expiresAt: Date) => Message,
) {
  if (!user.email) throw new Problem('forbidden');
  await sendMail(services, { userId: user.id, to: user.email, kind }, async () => {
    const { code, expiresAt } = await createCode(services, user.id, purpose, {
      minutes,
      provesEmail: true,
    });
    return message(code, expiresAt);
  });
}
