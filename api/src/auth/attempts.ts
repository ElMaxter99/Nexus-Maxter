import { eq, lte, sql } from 'drizzle-orm';
import { tellBlocked } from '../alerts/admins';
import { recordActivity } from '../audit/activity';
import { attempts } from '../db/schema';
import { Problem } from '../http/problem';
import type { Services } from '../services';
import { addressRange } from './client';
import type { Device } from './sessions';

export type Limit = { max: number; minutes: number };

export const limits = {
  account: { max: 5, minutes: 15 },
  passwordFromAnywhere: { max: 50, minutes: 15 },
  codeFromAnywhere: { max: 100, minutes: 24 * 60 },
  secondFactorFromAnywhere: { max: 100, minutes: 24 * 60 },
  address: { max: 100, minutes: 15 },
  passkeyFromAddress: { max: 60, minutes: 15 },
  phoneAccessFromAddress: { max: 60, minutes: 15 },
  linkFromAddress: { max: 60, minutes: 15 },
  linkCode: { max: 30, minutes: 15 },
  mail: { max: 5, minutes: 60 },
  mailRetry: { max: 1, minutes: 1 },
  mailFromAddress: { max: 20, minutes: 60 },
} satisfies Record<string, Limit>;

export async function countAttempt(
  { database, now }: Services,
  key: string,
  limit: Limit,
): Promise<{ left: number; resetsAt: Date }> {
  const time = now().getTime();
  const resetsAt = time + limit.minutes * 60_000;
  const [row] = await database
    .insert(attempts)
    .values({ key, count: 1, resetsAt: new Date(resetsAt) })
    .onConflictDoUpdate({
      target: attempts.key,
      set: {
        count: sql`case when ${attempts.resetsAt} <= ${time} then 1 else ${attempts.count} + 1 end`,
        resetsAt: sql`case when ${attempts.resetsAt} <= ${time} then ${resetsAt} else ${attempts.resetsAt} end`,
      },
    })
    .returning();
  if (!row || row.count > limit.max) {
    throw new Problem('tooManyAttempts', {
      retryAfterSeconds: secondsUntil(row?.resetsAt ?? new Date(resetsAt), time),
    });
  }
  return { left: limit.max - row.count, resetsAt: row.resetsAt };
}

export type Visitor = Device & { address: string };
export type Guess = {
  /** What is limited: the user, or whatever was typed when nobody has that name. */
  account: string;
  userId: string | undefined;
  kind: 'password' | 'code' | 'secondFactor';
  visitor: Visitor;
};

const wrongAnswers: Record<Guess['kind'], string> = {
  password: 'Contraseña incorrecta',
  code: 'Código incorrecto',
  secondFactor: 'Código incorrecto',
};

export async function guess<Result>(
  services: Services,
  { account, userId, kind, visitor }: Guess,
  failure: 'invalidCredentials' | 'invalidCode',
  check: () => Promise<Result | null | undefined | false>,
): Promise<Result> {
  const range = addressRange(visitor.address);
  const key = `${kind}:${account}:${range}`;
  await countAttempt(services, `address:${range}`, limits.address);
  const { left, resetsAt } = await countAttempt(services, key, limits.account);
  await countAttempt(services, `${kind}:${account}`, limits[`${kind}FromAnywhere`]);
  const result = await check();
  if (result === null || result === undefined || result === false) {
    if (userId) {
      const { device, place } = visitor;
      const actor = { userId, device, place };
      await recordActivity(services, actor, {
        action: 'signIn',
        summary: wrongAnswers[kind],
        failed: true,
      });
      if (left === 0) {
        await tellBlocked(services, userId, visitor, resetsAt).catch(console.error);
      }
    }
    throw new Problem(failure, { attemptsLeft: left });
  }
  await forgetAttempts(services, key);
  return result;
}

export async function forgetAttempts({ database }: Services, key: string) {
  await database.delete(attempts).where(eq(attempts.key, key));
}

export async function purgeAttempts({ database, now }: Services) {
  await database.delete(attempts).where(lte(attempts.resetsAt, now()));
}

function secondsUntil(moment: Date, time: number) {
  return Math.max(1, Math.ceil((moment.getTime() - time) / 1000));
}
