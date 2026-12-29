import { type AlertContent, alertMessage } from '../mail/messages';
import type { Services } from '../services';

const plain = (value: string) => value;
const shownRows: Record<string, (value: string) => string> = {
  Versión: plain,
  Etapa: plain,
  Servicio: plain,
  Motivo: plain,
  Cuenta: plain,
  Intentos: (value) => value.replace(' ', ' intentos '),
  Dispositivo: plain,
  Ahora: (value) => `Ahora ${value}`,
  Antes: (value) => `Antes ${value}`,
};
const LABELS = { pre: 'PRE', pro: 'PRO', npm: 'npm' };

export type PushText = { title: string; body: string; path: string; tag: string };

export function pushText(content: AlertContent, tag: string, { origin, now }: Services): PushText {
  const { preview } = alertMessage(content, { origin, now: now() });
  const details = (preview.rows ?? []).flatMap(({ label, value }) => {
    if (label === 'Lugar') return content.kind === 'signIn' ? [value] : [];
    return shownRows[label]?.(value) ?? [];
  });
  return {
    title: preview.title,
    body: [preview.label && LABELS[preview.label], ...details].filter(Boolean).join(' · '),
    path: content.path,
    tag,
  };
}

/**
 * Safari shows it and opens `navigate` by itself, always in the installed app.
 * The other browsers leave it to the service worker, which reads `data`.
 */
export function pushPayload({ title, body, path, tag }: PushText, { origin }: Services) {
  const url = `${origin}${path}`;
  return {
    web_push: 8030,
    notification: {
      title,
      body,
      navigate: url,
      lang: 'es',
      tag,
      icon: `${origin}/icons/icon-192.png`,
      data: { onActionClick: { default: { operation: 'navigateLastFocusedOrOpen', url } } },
    },
  };
}
