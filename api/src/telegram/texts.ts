import { z } from 'zod';

const MAX_TEXT = 500;

/** What each text can mention, and what it says until someone changes it. */
export const texts = {
  welcome: {
    fields: ['nombre', 'usuario', 'bot'],
    text: 'Hola, {nombre}. Conecta tu cuenta desde los ajustes de Nexus.',
    enabled: true,
  },
  connected: {
    fields: ['nombre', 'cuenta', 'bot'],
    text: 'Conectado a la cuenta {cuenta}',
    enabled: true,
  },
  expired: { fields: ['nombre', 'bot'], text: 'El enlace ha caducado', enabled: true },
  warning: {
    fields: ['nombre', 'aviso', 'avisos'],
    text: 'Vas muy rápido. Aviso {aviso} de {avisos}.',
    enabled: true,
  },
  muted: { fields: ['nombre', 'hora'], text: 'No te responderé hasta las {hora}.', enabled: true },
  blocked: { fields: ['nombre'], text: '', enabled: false },
  other: {
    fields: ['nombre', 'usuario', 'bot'],
    text: 'Solo envío avisos. Prueba con /ayuda.',
    enabled: true,
  },
} as const;

export type TextName = keyof typeof texts;
export type StoredText = { text: string; enabled: boolean };
export type StoredTexts = Partial<Record<TextName, StoredText>>;
export type Reply = { command: string; description: string; text: string };

export const textNames = Object.keys(texts) as [TextName, ...TextName[]];
const replyFields = ['nombre', 'usuario', 'bot'];

export const defaultReplies: Reply[] = [
  {
    command: 'ayuda',
    description: 'Cómo elegir los avisos',
    text: 'Los avisos se eligen en Ajustes, dentro de Nexus.',
  },
];

export const mentionsOnly = (fields: readonly string[]) => (text: string) =>
  [...text.matchAll(/\{([^{}]*)\}/g)].every(([, name = '']) => fields.includes(name));

const text = z.string().trim().max(MAX_TEXT);

export const textRequest = (name: TextName) =>
  z
    .object({ text: text.refine(mentionsOnly(texts[name].fields)), enabled: z.boolean() })
    .refine((stored) => stored.text || !stored.enabled);

export const replyRequest = z.object({
  command: z
    .string()
    .regex(/^[a-z0-9_]{1,32}$/)
    .refine((command) => command !== 'start'),
  description: z.string().trim().min(1).max(256),
  text: text.min(1).refine(mentionsOnly(replyFields)),
});

export const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{([^{}]*)\}/g, (whole, name) => values[name] ?? whole);
