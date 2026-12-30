import { type AlertContent, alertMessage, escapeHtml } from '../mail/messages';
import type { Services } from '../services';

const SHOWN_ROWS = [
  'Versión',
  'Etapa',
  'Activa',
  'Ahora',
  'Antes',
  'Motivo',
  'Previsto',
  'Cuenta',
  'Intentos',
  'Dispositivo',
  'Lugar',
  'Hasta',
];

export function telegramMessage(content: AlertContent, { origin, now }: Services, phrase?: string) {
  const { subject, preview } = alertMessage(content, { origin, now: now() });
  const rows = (preview.rows ?? []).filter(({ label }) => SHOWN_ROWS.includes(label));
  const lines = rows.map(({ label, value }) => `${label}: ${escapeHtml(value)}`);
  return {
    html: [
      `<b>${escapeHtml(subject)}</b>`,
      ...lines,
      ...(phrase ? [`<i>${escapeHtml(phrase)}</i>`] : []),
    ].join('\n'),
    button: { text: preview.button ?? 'Abrir', url: `${origin}${content.path}` },
  };
}
