import {
  and,
  count,
  desc,
  eq,
  exists,
  gt,
  isNull,
  lt,
  ne,
  notExists,
  or,
  type SQLWrapper,
  sql,
} from 'drizzle-orm';
import { z } from 'zod';
import { telegramAccounts, telegramModeration, telegramPeople, users } from '../db/schema';
import { localDate } from '../domain/calendar';
import { Problem } from '../http/problem';
import type { Services } from '../services';
import type { Chat } from './accounts';
import type { Limits } from './limits';
import { readSettings } from './settings';

export type Person = typeof telegramPeople.$inferSelect;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const KEPT_DAYS = 90;
const PAGE_SIZE = 20;

export const peopleQuery = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(['connected', 'muted', 'blocked']).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(PAGE_SIZE),
});

/** One statement, so that messages arriving together are all counted. */
export async function countMessage(services: Services, chat: Chat, updateId: number | null) {
  const { database, now } = services;
  const time = now();
  const day = localDate(time);
  const {
    day: storedDay,
    lastUpdateId,
    messagesToday,
    messagesInMinute,
    minuteStartedAt,
  } = telegramPeople;
  const sameMinute = sql`${minuteStartedAt} > ${time.getTime() - MINUTE}`;
  const seen = {
    name: chat.fullName,
    username: chat.username,
    day,
    lastMessageAt: time,
    lastUpdateId: updateId,
  };
  const [person] = await database
    .insert(telegramPeople)
    .values({
      chatId: chat.id,
      ...seen,
      messagesToday: 1,
      minuteStartedAt: time,
      messagesInMinute: 1,
      firstMessageAt: time,
    })
    .onConflictDoUpdate({
      target: telegramPeople.chatId,
      set: {
        ...seen,
        messagesToday: sql`case when ${storedDay} = ${day} then ${messagesToday} + 1 else 1 end`,
        messagesInMinute: sql`case when ${sameMinute} then ${messagesInMinute} + 1 else 1 end`,
        minuteStartedAt: sql`case when ${sameMinute} then ${minuteStartedAt} else ${time.getTime()} end`,
      },
      ...(updateId !== null && { setWhere: sql`${lastUpdateId} is not ${updateId}` }),
    })
    .returning();
  return person
    ? { person, repeated: false }
    : { person: await getPerson(services, chat.id), repeated: true };
}

export async function getPerson({ database }: Services, chatId: string): Promise<Person> {
  const [person] = await database
    .select()
    .from(telegramPeople)
    .where(eq(telegramPeople.chatId, chatId));
  if (!person) throw new Problem('notFound');
  return person;
}

/** As they stand now: a mute runs out and old warnings are forgotten. */
export function standingOf(person: Person, { forgetAfterDays }: Limits, now: Date) {
  const { moderatedAt, mutedUntil } = person;
  const expired = person.status === 'muted' && mutedUntil !== null && mutedUntil <= now;
  const forgotten =
    forgetAfterDays !== null &&
    moderatedAt !== null &&
    moderatedAt.getTime() <= now.getTime() - forgetAfterDays * DAY;
  const status = expired ? 'open' : person.status;
  return {
    status,
    mutedUntil: status === 'muted' ? mutedUntil : null,
    warnings: forgotten ? 0 : person.warnings,
    mutes: forgotten ? 0 : person.mutes,
  };
}

const isMuted = (now: Date) =>
  and(
    eq(telegramPeople.status, 'muted'),
    or(isNull(telegramPeople.mutedUntil), gt(telegramPeople.mutedUntil, now)),
  );

const contains = (column: SQLWrapper, wanted: string) =>
  sql`instr(lower(${column}), ${wanted}) > 0`;

const accountOf = ({ database }: Services) =>
  database
    .select({ one: sql`1` })
    .from(telegramAccounts)
    .where(eq(telegramAccounts.chatId, telegramPeople.chatId));

export async function countPeople({ database, now }: Services) {
  const time = now();
  const [row] = await database
    .select({
      people: count(),
      messagesToday: sql<number>`coalesce(sum(case when ${telegramPeople.day} = ${localDate(time)} then ${telegramPeople.messagesToday} else 0 end), 0)`,
      muted: sql<number>`count(case when ${isMuted(time)} then 1 end)`,
      blocked: sql<number>`count(case when ${telegramPeople.status} = 'blocked' then 1 end)`,
    })
    .from(telegramPeople);
  return row ?? { people: 0, messagesToday: 0, muted: 0, blocked: 0 };
}

export async function listPeople(
  services: Services,
  { search, status, limit }: z.infer<typeof peopleQuery>,
) {
  const { database, now } = services;
  const { limits } = await readSettings(services);
  const wanted = search?.replace(/^@/, '').toLowerCase();
  const matching = and(
    wanted
      ? or(contains(telegramPeople.name, wanted), contains(telegramPeople.username, wanted))
      : undefined,
    status === 'connected' ? exists(accountOf(services)) : undefined,
    status === 'muted' ? isMuted(now()) : undefined,
    status === 'blocked' ? eq(telegramPeople.status, 'blocked') : undefined,
  );
  const [found, [counted]] = await Promise.all([
    database
      .select({
        person: telegramPeople,
        connected: sql<number>`exists ${accountOf(services)}`,
      })
      .from(telegramPeople)
      .where(matching)
      .orderBy(desc(telegramPeople.lastMessageAt), desc(telegramPeople.chatId))
      .limit(limit),
    database.select({ total: count() }).from(telegramPeople).where(matching),
  ]);
  return {
    people: found.map(({ person, connected }) => ({
      ...visible(person, limits, now()),
      connected: Boolean(connected),
    })),
    total: counted?.total ?? 0,
  };
}

export async function describePerson(services: Services, chatId: string) {
  const { database, now } = services;
  const [person, { limits }, accounts, moderation] = await Promise.all([
    getPerson(services, chatId),
    readSettings(services),
    database
      .select({ username: users.username })
      .from(telegramAccounts)
      .innerJoin(users, eq(users.id, telegramAccounts.userId))
      .where(eq(telegramAccounts.chatId, chatId))
      .orderBy(users.username),
    database
      .select({
        id: telegramModeration.id,
        summary: telegramModeration.summary,
        moderator: telegramModeration.moderator,
        createdAt: telegramModeration.createdAt,
      })
      .from(telegramModeration)
      .where(eq(telegramModeration.chatId, chatId))
      .orderBy(desc(telegramModeration.createdAt), sql`${telegramModeration}.rowid desc`)
      .limit(PAGE_SIZE),
  ]);
  return {
    ...visible(person, limits, now()),
    accounts: accounts.map(({ username }) => username),
    firstMessageAt: person.firstMessageAt,
    moderation,
  };
}

function visible(person: Person, limits: Limits, now: Date) {
  const { status, mutedUntil, warnings } = standingOf(person, limits, now);
  return {
    id: person.chatId,
    name: person.name,
    username: person.username,
    status,
    mutedUntil,
    warnings: Math.min(warnings, limits.warnings),
    maxWarnings: limits.warnings,
    messagesToday: person.day === localDate(now) ? person.messagesToday : 0,
    lastMessageAt: person.lastMessageAt,
  };
}

/** Blocked people stay, or they could come back by waiting. */
export async function purgePeople(services: Services) {
  await services.database
    .delete(telegramPeople)
    .where(
      and(
        lt(telegramPeople.lastMessageAt, new Date(services.now().getTime() - KEPT_DAYS * DAY)),
        ne(telegramPeople.status, 'blocked'),
        notExists(accountOf(services)),
      ),
    );
}
