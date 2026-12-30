import { inject, signal } from '@angular/core';
import { Confirmation, cancelled } from '../core/confirmation';

export const BOT_API = '/admin/telegram';
export const BOT_PATH = '/integrations/telegram';
export const backToBot = { path: BOT_PATH, label: 'Telegram' };
export const backToMessages = { path: `${BOT_PATH}/messages`, label: 'Mensajes' };

export type TextName =
  'welcome' | 'connected' | 'expired' | 'warning' | 'muted' | 'blocked' | 'other';
export type BotText = {
  name: TextName;
  text: string;
  enabled: boolean;
  fields: string[];
  original: string;
};
export type Reply = { command: string; description: string; text: string };
export type PhraseKind = 'success' | 'failure' | 'approval';
export type BotPhrases = {
  kind: PhraseKind;
  /** Nothing here until someone saves them. */
  phrases: string[] | null;
  suggested: string[];
  fields: string[];
};
export type Messages = {
  username: string;
  texts: BotText[];
  replies: Reply[];
  phrases: BotPhrases[];
};

export type PersonStatus = 'open' | 'muted' | 'blocked';
export type PersonSummary = {
  id: string;
  name: string;
  username: string | null;
  status: PersonStatus;
  mutedUntil: string | null;
  warnings: number;
  maxWarnings: number;
  messagesToday: number;
  lastMessageAt: string;
};

export const textNames: Record<TextName, string> = {
  welcome: 'Bienvenida',
  connected: 'Cuenta conectada',
  expired: 'Enlace caducado',
  warning: 'Aviso',
  muted: 'Silencio',
  blocked: 'Bloqueo',
  other: 'Cualquier otro mensaje',
};

export const phraseKinds: Record<PhraseKind, string> = {
  success: 'Despliegue correcto',
  failure: 'Fallo',
  approval: 'Pendiente de aprobar',
};

export const MAX_TEXT = 500;
export const replyFields = ['nombre', 'usuario', 'bot'];

const examples: Record<string, string> = {
  nombre: 'Lucía',
  usuario: '@luciavidal',
  cuenta: 'lucia',
  aviso: '1',
  avisos: '2',
  hora: '21:42',
  componente: 'Tienda-API',
  version: 'v1.31.0',
  entorno: 'PRO',
};

const mentions = /\{([^{}]*)\}/g;

export function unknownMention(text: string, fields: readonly string[]) {
  const unknown = [...text.matchAll(mentions)].find(([, name = '']) => !fields.includes(name));
  return unknown && `${unknown[0]} no existe`;
}

export const exampleOf = (text: string, bot: string) =>
  text.replace(mentions, (whole, name) => (name === 'bot' ? `@${bot}` : examples[name]) ?? whole);

/** Runs one change at a time, asking for the second factor when it is needed. */
export function createChange<Kind extends string = 'save'>() {
  const confirmation = inject(Confirmation);
  const busy = signal<Kind | undefined>(undefined);
  const problem = signal<unknown>(undefined);
  const run = async (kind: Kind, action: () => Promise<unknown>) => {
    if (busy()) return false;
    busy.set(kind);
    problem.set(undefined);
    try {
      return (await confirmation.guard(action)) !== cancelled;
    } catch (error) {
      problem.set(error);
      return false;
    } finally {
      busy.set(undefined);
    }
  };
  return { busy: busy.asReadonly(), problem, run };
}
