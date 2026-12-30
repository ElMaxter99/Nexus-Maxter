import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { telegramPeople } from '../db/schema';
import { type AlertContent, labelNames } from '../mail/messages';
import type { Services } from '../services';
import type { TelegramAccount } from './accounts';
import { greet } from './moderation';
import { readSettings } from './settings';
import { fill, mentionsOnly } from './texts';

const MAX_PHRASES = 10;
const MAX_LENGTH = 120;

export const phraseFields = ['nombre', 'componente', 'version', 'entorno'];
export const phraseKinds = ['success', 'failure', 'approval'] as const;
export type PhraseKind = (typeof phraseKinds)[number];
export type StoredPhrases = Partial<Record<PhraseKind, string[]>>;

/** Shown to the superadmin until they save their own. None is sent before that. */
export const suggestedPhrases: Record<PhraseKind, string[]> = {
  success: [
    '¡Marchando una de {componente}!',
    'Otra que sale del horno: {version}.',
    'Ya puedes cerrar el portátil, {nombre}.',
  ],
  failure: ['Houston, tenemos un problema.', 'Respira, {nombre}: sigue la versión de antes.'],
  approval: [],
};

export const phrasesRequest = z.object({
  phrases: z
    .array(z.string().trim().min(1).max(MAX_LENGTH).refine(mentionsOnly(phraseFields)))
    .max(MAX_PHRASES),
});

const kindOf = ({ kind }: AlertContent): PhraseKind | undefined => {
  if (kind === 'success' || kind === 'failure') return kind;
  return kind === 'approval' || kind === 'review' ? 'approval' : undefined;
};

export async function pickPhrase(
  services: Services,
  { chatId, name }: Pick<TelegramAccount, 'chatId' | 'name'>,
  content: AlertContent,
) {
  const kind = kindOf(content);
  if (!kind || !('component' in content)) return undefined;
  const phrases = (await readSettings(services)).phrases[kind] ?? [];
  const phrase = phrases[Math.floor(Math.random() * phrases.length)];
  if (!phrase) return undefined;
  const [person] = await services.database
    .select({ name: telegramPeople.name })
    .from(telegramPeople)
    .where(eq(telegramPeople.chatId, chatId));
  return fill(phrase, {
    nombre: greet(person?.name ?? name, null).nombre,
    componente: content.component,
    version: content.version,
    entorno: labelNames[content.library ? 'npm' : content.environment],
  });
}
