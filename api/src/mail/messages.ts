import { localDate, TIME_ZONE } from '../domain/calendar';
import type { EnvironmentName, RunReason } from '../domain/rules';

export type Message = { subject: string; text: string; html: string; preview: Preview };

export type LogLine = { text: string; failed: boolean };
type AlertBase = {
  component: string;
  environment: EnvironmentName;
  library?: boolean;
  version: string;
  at: string;
  path: `/${string}`;
};
export type DeploymentAlert = AlertBase &
  (
    | { kind: 'failure'; stage: string; activeVersion: string | null; log: LogLine[] }
    | { kind: 'notDeployed'; reasons: RunReason[]; activeVersion: string | null }
    | {
        kind: 'notCreated';
        reason: RunReason;
        branches: string[];
        activeVersion: string | null;
      }
    | { kind: 'review'; activeVersion: string | null; irreversible?: boolean }
    | { kind: 'approval'; activeVersion: string | null }
    | { kind: 'success'; previousVersion: string | null; automatic?: boolean }
  );
export type ConnectionAlert = {
  kind: 'connection';
  provider: keyof typeof providerNames;
  account: string;
  uses: string[];
  at: string;
  path: `/${string}`;
} & ({ event: 'expiring'; daysLeft: number } | { event: 'expired' | 'lostAccess' });
export type IntegrationAlert = {
  kind: 'integration';
  provider: 'mail' | 'github' | 'vercel' | 'telegram';
  service?: string;
  at: string;
  path: `/${string}`;
};
type VisitAlert = {
  username: string;
  device: string;
  place: string | null;
  at: string;
  path: `/${string}`;
};
type SignInAlert = VisitAlert & { kind: 'signIn' };
type BlockedAlert = VisitAlert & { kind: 'blocked'; attempts: number; until: string };
export type AlertContent =
  DeploymentAlert | ConnectionAlert | IntegrationAlert | SignInAlert | BlockedAlert;

type Label = EnvironmentName | 'npm';
type Row = { label: string; value: string; monospace?: boolean };
type Content = {
  title: string;
  label?: Label;
  code?: string;
  rows?: Row[];
  log?: LogLine[];
  button?: { label: string; url: string };
  footnote?: string;
};

/** What a mail said, without the code it may have carried. */
export type Preview = Pick<Content, 'title' | 'label' | 'rows' | 'log'> & {
  hidesCode: boolean;
  button?: string;
};

const FONT = "'Instrument Sans',system-ui,-apple-system,'Segoe UI',sans-serif";
const MONOSPACE = "'IBM Plex Mono',ui-monospace,Menlo,Consolas,monospace";
export const labelNames: Record<Label, string> = { pre: 'PRE', pro: 'PRO', npm: 'npm' };
const labelColors: Record<Label, string> = {
  pre: 'border-color:#2A2420;background:#FFFFFF;color:#2A2420',
  pro: 'border-color:#2A2420;background:#2A2420;color:#FAF7F4',
  npm: 'border-color:#7B3F61;background:#F5E9EF;color:#7B3F61',
};
const BRAND = '<p style="margin:0;font-size:16px;font-weight:700">Nexus</p>';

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

type AccessCode = { code: string; expiresAt: Date; username: string; origin: string };

export function invitationMessage(access: AccessCode): Message {
  return accessMessage('Ya tienes acceso a Nexus', 'Entrar', '/code', access);
}

export function passwordMessage(access: AccessCode): Message {
  return accessMessage('Cambia tu contraseña', 'Cambiar contraseña', '/recover/code', access);
}

function accessMessage(
  title: string,
  label: string,
  path: string,
  { code, expiresAt, username, origin }: AccessCode,
) {
  return compose({
    title,
    code,
    rows: [
      { label: 'Usuario', value: username },
      { label: 'Caduca', value: `Mañana, ${time(expiresAt)}` },
    ],
    button: { label, url: `${origin}${path}?user=${encodeURIComponent(username)}` },
  });
}

const reasonNames: Record<RunReason, string> = {
  ciFailed: 'CI con fallos',
  ciRunning: 'CI en curso',
  preNotDeployed: 'Sin pasar por PRE',
  deploymentInProgress: 'Otro despliegue en curso',
  versionUnavailable: 'Versión no disponible',
  serverOffline: 'Servidor sin conexión',
  notSupported: 'Despliegue no disponible',
  weekend: 'Fin de semana',
  hours: 'Fuera de horario',
  missed: 'Nexus no estaba activo',
  unavailable: 'Proveedor sin respuesta',
  retired: 'Versión retirada',
  conflict: 'Las ramas chocan',
  taken: 'El tag ya existe',
  protected: 'GitHub no permite mover las ramas',
  tagWorkflow: 'Workflow de PRO distinto',
  preFailed: 'PRE ha fallado',
  moved: 'La rama ha cambiado',
};

export function alertMessage(
  content: AlertContent,
  { origin, now }: { origin: string; now: Date },
): Message {
  if (content.kind === 'connection') return connectionMessage(content, { origin, now });
  if (content.kind === 'integration') return integrationMessage(content, { origin, now });
  if (content.kind === 'signIn' || content.kind === 'blocked') {
    return visitMessage(content, { origin, now });
  }
  const { component, library, path } = content;
  const label = library ? 'npm' : content.environment;
  const at = dayAndTime(new Date(content.at), now);
  const version = { label: 'Versión', value: content.version, monospace: true };
  const other = (label: string, value: string | null) =>
    value ? [{ label, value, monospace: true }] : [];
  const button = (label: string) => ({ label, url: `${origin}${path}` });
  const wasScheduled = path.includes('/schedules/');

  switch (content.kind) {
    case 'failure':
      return compose({
        title: `Ha fallado ${component}`,
        label,
        rows: [
          version,
          { label: 'Etapa', value: content.stage },
          { label: 'Hora', value: at },
          ...other('Activa', content.activeVersion),
        ],
        log: content.log,
        button: button('Ver el fallo'),
      });
    case 'notDeployed':
      return compose({
        title: `No se ha desplegado ${component}`,
        label,
        rows: [
          version,
          { label: 'Motivo', value: content.reasons.map((name) => reasonNames[name]).join(', ') },
          { label: 'Previsto', value: at },
          ...other('Activa', content.activeVersion),
        ],
        button: button(wasScheduled ? 'Ver el programado' : 'Ver versiones'),
      });
    case 'notCreated': {
      const [into, from] = content.branches;
      return compose({
        title: `No se ha creado ${content.version || 'la versión'} de ${component}`,
        rows: [
          {
            label: 'Motivo',
            value: into && from ? `${into} choca con ${from}` : reasonNames[content.reason],
          },
          { label: 'Previsto', value: at },
          ...other('Activa', content.activeVersion),
        ],
        button: button(wasScheduled ? 'Ver el programado' : 'Crear versión'),
      });
    }
    case 'review':
      return compose({
        title: `${content.version} de ${component} te espera`,
        rows: [
          { label: 'Motivo', value: content.irreversible ? 'Sin vuelta atrás' : 'Cambio grande' },
          { label: 'Previsto', value: at },
          ...other('Activa', content.activeVersion),
        ],
        button: button(`Revisar ${content.version}`),
      });
    case 'approval':
      return compose({
        title: `${component} espera tu aprobación`,
        label,
        rows: [version, ...other('Ahora', content.activeVersion), { label: 'Hora', value: at }],
        button: button('Revisar'),
      });
    case 'success':
      if (content.automatic) {
        return compose({
          title: `${content.version} de ${component} está en ${labelNames[label]}`,
          label,
          rows: [{ label: 'Desplegada', value: at }, ...other('Antes', content.previousVersion)],
          button: button('Ver o volver atrás'),
        });
      }
      return compose({
        title: library
          ? `Se ha publicado ${component}`
          : `${component} está en ${labelNames[label]}`,
        label,
        rows: [version, ...other('Antes', content.previousVersion), { label: 'Hora', value: at }],
        button: button(library ? 'Ver publicación' : 'Ver el despliegue'),
      });
  }
}

const providerNames = {
  github: 'GitHub',
  vercel: 'Vercel',
  render: 'Render',
  npm: 'npm',
  telegram: 'Telegram',
};
const SHOWN_USES = 3;

function connectionMessage(
  content: ConnectionAlert,
  { origin, now }: { origin: string; now: Date },
): Message {
  const { event, provider, account, uses, path } = content;
  const name = providerNames[provider];
  const at = new Date(content.at);
  const lost = event === 'lostAccess';
  const moment = {
    expiring: { label: 'Caduca', value: fullDay(at) },
    expired: { label: 'Caducó', value: dayAndTime(at, now) },
    lostAccess: { label: 'Desde', value: dayAndTime(at, now) },
  }[event];
  return compose({
    title: connectionTitle(content, name),
    rows: [
      { label: 'Cuenta', value: account },
      moment,
      ...(uses.length > 0 ? [{ label: 'En uso', value: listed(uses) }] : []),
    ],
    button: { label: lost ? 'Volver a conectar' : 'Cambiar token', url: `${origin}${path}` },
  });
}

function integrationMessage(
  { provider, service, at, path }: IntegrationAlert,
  { origin, now }: { origin: string; now: Date },
): Message {
  const name = provider === 'mail' ? 'correo' : providerNames[provider];
  return compose({
    title:
      provider === 'mail'
        ? 'Nexus no puede enviar correos'
        : `Nexus ha perdido el acceso a ${name}`,
    rows: [
      ...(service ? [{ label: 'Servicio', value: service }] : []),
      { label: 'Desde', value: dayAndTime(new Date(at), now) },
      { label: 'Motivo', value: 'Clave rechazada' },
    ],
    button: { label: `Revisar ${name}`, url: `${origin}${path}` },
  });
}

function visitMessage(
  content: SignInAlert | BlockedAlert,
  { origin, now }: { origin: string; now: Date },
): Message {
  const { device, place, path } = content;
  const username = content.username.charAt(0).toUpperCase() + content.username.slice(1);
  const from = [
    { label: 'Dispositivo', value: device },
    ...(place ? [{ label: 'Lugar', value: place }] : []),
  ];
  const url = `${origin}${path}`;
  if (content.kind === 'signIn') {
    return compose({
      title: `Entrada nueva en ${username}`,
      rows: [...from, { label: 'Hora', value: dayAndTime(new Date(content.at), now) }],
      button: { label: 'Ver sesiones', url },
    });
  }
  return compose({
    title: `Entrada bloqueada para ${username}`,
    rows: [
      { label: 'Intentos', value: `${content.attempts} fallidos` },
      ...from,
      { label: 'Hasta', value: dayAndTime(new Date(content.until), now) },
    ],
    button: { label: 'Ver usuario', url },
  });
}

function connectionTitle(content: ConnectionAlert, name: string) {
  if (content.event === 'expiring') {
    const { daysLeft } = content;
    return `El token de ${name} caduca en ${daysLeft} ${daysLeft === 1 ? 'día' : 'días'}`;
  }
  return content.event === 'expired'
    ? `El token de ${name} ha caducado`
    : `Nexus ha perdido el acceso a ${name}`;
}

function listed(names: string[]) {
  const hidden = names.length - SHOWN_USES;
  const shown = hidden > 0 ? [...names.slice(0, SHOWN_USES), `${hidden} más`] : names;
  return new Intl.ListFormat('es').format(shown);
}

export function testMessage(): Message {
  return compose({ title: 'Correo de prueba' });
}

function compose({ title, label, code, rows = [], log = [], button, footnote }: Content): Message {
  const details = rows.map((row) => `${row.label}: ${row.value}`).join('\n');
  const plainLog = log.map((line) => line.text).join('\n');
  const prefix = label && labelNames[label];
  const text = [prefix, title, code, details, plainLog, button?.url, footnote]
    .filter(Boolean)
    .join('\n\n');
  const blocks = [
    label ? headerWithBadge(label) : BRAND,
    `<h1 style="margin:0;font-size:26px;line-height:1.25;font-weight:600;letter-spacing:-0.02em">${escapeHtml(title)}</h1>`,
    code &&
      `<p style="margin:0;padding:20px;border-radius:12px;background:#F5E9EF;text-align:center;font-family:${MONOSPACE};font-size:34px;line-height:1.25;font-weight:600;letter-spacing:.2em">${escapeHtml(code)}</p>`,
    rows.length > 0 &&
      `<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse">${rows.map(row).join('')}</table>`,
    log.length > 0 &&
      `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:separate;border-spacing:0;padding:14px 0;border-radius:14px;background:#1C1816;font-family:${MONOSPACE};font-size:13px;line-height:22px">${log.map(logLine).join('')}</table>`,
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
  const preview = {
    title,
    ...(label && { label }),
    rows,
    log,
    hidesCode: Boolean(code),
    ...(button && { button: button.label }),
  };
  return { subject: prefix ? `${prefix} · ${title}` : title, text, html, preview };
}

function headerWithBadge(label: Label) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%"><tr><td>${BRAND}</td><td align="right"><span style="display:inline-block;padding:3px 8px;border:1.5px solid;border-radius:6px;${labelColors[label]};font-size:12px;line-height:15px;font-weight:700;letter-spacing:.04em">${labelNames[label]}</span></td></tr></table>`;
}

function logLine({ text, failed }: LogLine, index: number) {
  const colors = failed ? 'background:#47231F;color:#F5A095' : 'color:#F4EEE9';
  return `<tr><td style="width:18px;padding:0 0 0 16px;text-align:right;vertical-align:top;color:#BDB1A9${failed ? ';background:#47231F' : ''}">${index + 1}</td><td style="padding:0 16px 0 14px;word-break:break-word;${colors}">${escapeHtml(text)}</td></tr>`;
}

function row({ label, value, monospace }: Row) {
  const font = monospace
    ? `font-family:${MONOSPACE};font-size:14px;font-weight:500`
    : 'font-size:15px;font-weight:600';
  return `<tr><td style="width:108px;padding:6px 0;font-size:14px;font-weight:500;color:#655B54">${escapeHtml(label)}</td><td style="padding:6px 0;${font}">${escapeHtml(value)}</td></tr>`;
}

export function time(moment: Date) {
  return moment.toLocaleTimeString('es-ES', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: TIME_ZONE,
  });
}

function fullDay(moment: Date) {
  return moment.toLocaleDateString('es-ES', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: TIME_ZONE,
  });
}

function dayAndTime(moment: Date, now: Date) {
  if (localDate(moment) === localDate(now)) return `Hoy, ${time(moment)}`;
  const day = moment.toLocaleDateString('es-ES', {
    day: 'numeric',
    month: 'short',
    timeZone: TIME_ZONE,
  });
  return `${day}, ${time(moment)}`;
}

export function escapeHtml(value: string) {
  const entities: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
  };
  return value.replace(/[&<>"]/g, (character) => entities[character] ?? character);
}
