export type Message = { subject: string; text: string; html: string };

type Row = { label: string; value: string };
type Content = {
  title: string;
  code?: string;
  rows?: Row[];
  button?: { label: string; url: string };
  footnote?: string;
};

const TIME_ZONE = 'Europe/Madrid';
const FONT = "'Instrument Sans',system-ui,-apple-system,'Segoe UI',sans-serif";
const MONOSPACE = "'IBM Plex Mono',ui-monospace,Menlo,Consolas,monospace";

export function codeMessage({
  code,
  expiresAt,
  device,
  place,
}: {
  code: string;
  expiresAt: Date;
  device: string;
  place: string | null;
}): Message {
  return compose({
    title: 'Tu código para entrar',
    code,
    rows: [
      { label: 'Caduca', value: `A las ${time(expiresAt)}` },
      { label: 'Dispositivo', value: device },
      ...(place ? [{ label: 'Lugar', value: place }] : []),
    ],
    footnote: 'Si no has sido tú, ignora este correo.',
  });
}

export function invitationMessage({
  code,
  expiresAt,
  username,
  origin,
}: {
  code: string;
  expiresAt: Date;
  username: string;
  origin: string;
}): Message {
  return compose({
    title: 'Ya tienes acceso a Nexus',
    code,
    rows: [
      { label: 'Usuario', value: username },
      { label: 'Caduca', value: `Mañana, ${time(expiresAt)}` },
    ],
    button: { label: 'Entrar', url: `${origin}/codigo?usuario=${encodeURIComponent(username)}` },
  });
}

export function testMessage(): Message {
  return compose({ title: 'Correo de prueba' });
}

function compose({ title, code, rows = [], button, footnote }: Content): Message {
  const details = rows.map(({ label, value }) => `${label}: ${value}`).join('\n');
  const text = [title, code, details, button?.url, footnote].filter(Boolean).join('\n\n');
  const blocks = [
    `<p style="margin:0;font-size:16px;font-weight:700">Nexus</p>`,
    `<h1 style="margin:0;font-size:26px;line-height:1.25;font-weight:600;letter-spacing:-0.02em">${escapeHtml(title)}</h1>`,
    code &&
      `<p style="margin:0;padding:20px;border-radius:12px;background:#F5E9EF;text-align:center;font-family:${MONOSPACE};font-size:34px;line-height:1.25;font-weight:600;letter-spacing:.2em">${escapeHtml(code)}</p>`,
    rows.length > 0 &&
      `<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse">${rows.map(row).join('')}</table>`,
    button &&
      `<a href="${escapeHtml(button.url)}" style="display:block;padding:13px 18px;border-radius:10px;background:#7B3F61;color:#FFFFFF;font-size:15px;font-weight:600;text-align:center;text-decoration:none">${escapeHtml(button.label)}</a>`,
    footnote && `<p style="margin:0;font-size:14px;color:#655B54">${escapeHtml(footnote)}</p>`,
  ].filter(Boolean);
  const html = `<!doctype html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:24px 16px;background:#F3EEE9;font-family:${FONT};color:#2A2420">
<table role="presentation" align="center" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px;margin:0 auto;background:#FFFFFF;border-radius:14px"><tr><td style="padding:13px 24px">
${blocks.map((block) => `<div style="padding:11px 0">${block}</div>`).join('\n')}
</td></tr></table>
</body>
</html>`;
  return { subject: title, text, html };
}

function row({ label, value }: Row) {
  return `<tr><td style="width:108px;padding:6px 0;font-size:14px;font-weight:500;color:#655B54">${escapeHtml(label)}</td><td style="padding:6px 0;font-size:15px;font-weight:600">${escapeHtml(value)}</td></tr>`;
}

function time(moment: Date) {
  return moment.toLocaleTimeString('es-ES', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: TIME_ZONE,
  });
}

function escapeHtml(value: string) {
  const entities: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
  };
  return value.replace(/[&<>"]/g, (character) => entities[character] ?? character);
}
