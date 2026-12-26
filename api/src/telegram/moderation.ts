import { eq } from 'drizzle-orm';
import { telegramModeration, telegramPeople } from '../db/schema';
import { localDate, TIME_ZONE } from '../domain/calendar';
import { Problem } from '../http/problem';
import { requireIntegration } from '../integrations/settings';
import { escapeHtml, time } from '../mail/messages';
import { sendMessage } from '../providers/telegram';
import type { Services } from '../services';
import { removeChat } from './accounts';
import { getPerson, type Person, standingOf } from './people';
import { readSettings, type Settings, textOf } from './settings';
import { fill, type TextName, texts } from './texts';

type Decision = {
  changes: Partial<Person>;
  summary: string;
  text?: string | undefined;
};

const MINUTE = 60_000;
const durations: Record<number, string> = {
  10: '10 minutos',
  60: '1 hora',
  1440: '24 horas',
  10080: '7 días',
};

/** What to answer someone who has just gone over the limit, if anything. */
export async function penalize(services: Services, person: Person, settings: Settings) {
  const { limits } = settings;
  const { warnings, mutes } = standingOf(person, limits, services.now());
  if (warnings < limits.warnings) {
    return apply(services, person, warn(services, person, settings));
  }
  if (mutes >= limits.mutes) return apply(services, person, block(person, settings));
  const minutes = mutes === 0 ? limits.firstMuteMinutes : limits.nextMuteMinutes;
  return apply(services, person, mute(services, person, settings, minutes));
}

/** Warning someone by hand always tells them, even when the bot does not do it by itself. */
export async function warnPerson(services: Services, chatId: string, moderator: string) {
  const [person, settings] = await load(services, chatId);
  const { text } = textOf(settings, 'warning');
  const spoken = { text: text || texts.warning.text, enabled: true };
  const decision = warn(services, person, {
    ...settings,
    texts: { ...settings.texts, warning: spoken },
  });
  await write(services, chatId, decision.text ?? '');
  await apply(services, person, decision, moderator);
  return person;
}

export async function mutePerson(
  services: Services,
  chatId: string,
  minutes: number | null,
  moderator: string,
) {
  const [person, settings] = await load(services, chatId);
  await applyAndTell(services, person, mute(services, person, settings, minutes), moderator);
  return person;
}

export async function blockPerson(services: Services, chatId: string, moderator: string) {
  const [person, settings] = await load(services, chatId);
  await applyAndTell(services, person, block(person, settings), moderator);
  return person;
}

export async function forgivePerson(services: Services, chatId: string, moderator: string) {
  const [person, { limits }] = await load(services, chatId, true);
  const { status } = standingOf(person, limits, services.now());
  if (status === 'open') throw new Problem('alreadyDone');
  const summary = status === 'blocked' ? 'Bloqueo quitado' : 'Silencio quitado';
  const changes = { status: 'open', mutedUntil: null, warnings: 0, mutes: 0 } as const;
  await apply(services, person, { changes, summary }, moderator);
  return { person, summary };
}

async function load(services: Services, chatId: string, evenBlocked = false) {
  const [person, settings] = await Promise.all([
    getPerson(services, chatId),
    readSettings(services),
  ]);
  if (person.status === 'blocked' && !evenBlocked) throw new Problem('alreadyDone');
  return [person, settings] as const;
}

function warn({ now }: Services, person: Person, settings: Settings): Decision {
  const { limits } = settings;
  const { warnings, mutes } = standingOf(person, limits, now());
  const next = Math.min(warnings + 1, limits.warnings);
  return {
    changes: { warnings: next, mutes },
    summary: `Aviso ${next} de ${limits.warnings}`,
    text: say(settings, 'warning', person, {
      aviso: String(next),
      avisos: String(limits.warnings),
    }),
  };
}

function mute(
  { now }: Services,
  person: Person,
  settings: Settings,
  minutes: number | null,
): Decision {
  const { warnings, mutes } = standingOf(person, settings.limits, now());
  const mutedUntil = minutes === null ? null : new Date(now().getTime() + minutes * MINUTE);
  return {
    changes: { status: 'muted', mutedUntil, warnings, mutes: mutes + 1 },
    summary: minutes === null ? 'Silencio' : `Silencio de ${durations[minutes]}`,
    text: mutedUntil
      ? say(settings, 'muted', person, { hora: hourOf(mutedUntil, now()) })
      : undefined,
  };
}

const block = (person: Person, settings: Settings): Decision => ({
  changes: { status: 'blocked', mutedUntil: null },
  summary: 'Bloqueo',
  text: say(settings, 'blocked', person),
});

export function say(
  settings: Settings,
  textName: TextName,
  { name, username }: Pick<Person, 'name' | 'username'>,
  values: Record<string, string> = {},
) {
  const { text, enabled } = textOf(settings, textName);
  return enabled ? fill(text, { ...greet(name, username), ...values }) : undefined;
}

export function greet(name: string, username: string | null) {
  const [firstName = name] = name.split(' ');
  return { nombre: firstName, usuario: username ? `@${username}` : firstName };
}

async function apply(
  services: Services,
  { chatId }: Person,
  { changes, summary, text }: Decision,
  moderator: string | null = null,
) {
  const { database, now } = services;
  await database
    .update(telegramPeople)
    .set({ ...changes, moderatedAt: now() })
    .where(eq(telegramPeople.chatId, chatId));
  await database
    .insert(telegramModeration)
    .values({ id: crypto.randomUUID(), chatId, summary, moderator, createdAt: now() });
  if (changes.status === 'blocked') await removeChat(services, chatId);
  return text;
}

/** The decision stands even when the message about it does not arrive. */
async function applyAndTell(
  services: Services,
  person: Person,
  decision: Decision,
  moderator: string,
) {
  await apply(services, person, decision, moderator);
  if (!decision.text) return;
  await write(services, person.chatId, decision.text).catch((error) =>
    console.error('Telegram moderation not told', error),
  );
}

async function write(services: Services, chatId: string, text: string) {
  await sendMessage(await requireIntegration(services, 'telegram'), chatId, escapeHtml(text));
}

function hourOf(moment: Date, now: Date) {
  if (localDate(moment) === localDate(now)) return time(moment);
  const day = moment.toLocaleDateString('es-ES', {
    day: 'numeric',
    month: 'short',
    timeZone: TIME_ZONE,
  });
  return `${time(moment)} del ${day}`;
}
