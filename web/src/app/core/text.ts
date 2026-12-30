import { ApiProblem } from './api';

export function displayName(username: string) {
  return username.charAt(0).toUpperCase() + username.slice(1);
}

const messages: Partial<Record<string, string>> = {
  appOutdated: 'Hay que actualizar Nexus',
  accessRequestExpired: 'Ha caducado',
  accountSuspended: 'Tu cuenta está suspendida',
  authorizationExpired: 'La conexión ha caducado',
  emailTaken: 'Ya hay un usuario con ese correo',
  invalidCredentials: 'Usuario o contraseña incorrectos',
  invalidRequest: 'Revisa los datos',
  mailNotConfigured: 'Falta configurar el correo',
  nameTaken: 'Ya existe otro con ese nombre',
  notFound: 'Ya no existe',
  passkeyDismissed: 'No se ha usado la passkey',
  passkeyMissing: 'Todavía no tienes una passkey',
  passkeyRejected: 'Esta passkey ya no sirve para entrar',
  passkeyRepeated: 'Este dispositivo ya tiene una passkey',
  passkeyUnable: 'Este dispositivo no abre secretos',
  repositoryChanged: 'Ha cambiado en GitHub',
  offline: 'Sin conexión con Nexus',
  serverTaken: 'Ya está en otro servidor',
  usernameTaken: 'Ya hay un usuario con ese nombre',
};

const mailReasons: Partial<Record<string, string>> = {
  unreachable: 'no responde',
  encryption: 'no admite este cifrado',
  credentials: 'rechaza las credenciales',
  sender: 'rechaza el remitente',
  recipient: 'rechaza el destinatario',
  quota: 'ha llegado al límite de envíos',
};

const unreadyReasons: Partial<Record<string, string>> = {
  registry: 'Falta registry.yaml en nexus-config',
  public: 'nexus-config tiene que ser privado',
  keys: 'Las claves de nexus-config no son las tuyas',
  environment: 'Falta conectar el servidor',
  recovery: 'Falta el código de recuperación',
};

const providerReasons: Partial<Record<string, string>> = {
  credentials: 'no acepta el acceso',
  permissions: 'no da permiso',
  quota: 'ha llegado al límite de consultas',
  photo: 'no ha aceptado la foto',
};

export function problemText(error: unknown, service?: string) {
  if (!(error instanceof ApiProblem)) return 'Algo ha fallado';
  const { attemptsLeft, reason } = error.details;
  if (error.code === 'invalidCode') return `Código incorrecto${attemptsText(attemptsLeft)}`;
  if (error.code === 'mailRejected') {
    return `${service ?? 'El correo'} ${mailReasons[reason ?? ''] ?? 'rechaza el envío'}`;
  }
  if (error.code === 'connectionInUse') return `${service ?? 'La conexión'} está en uso`;
  if (error.code === 'providerRejected') {
    return `${service ?? 'El proveedor'} ${providerReasons[reason ?? ''] ?? 'no responde'}`;
  }
  if (error.code === 'repositoryNotReady') return unreadyReasons[reason ?? ''] ?? 'Algo ha fallado';
  if (error.code === 'checksFailed' && reason === 'unsigned')
    return 'Hay cambios sin firmar en GitHub';
  return messages[error.code] ?? 'Algo ha fallado';
}

export function attemptsText(left?: number) {
  if (!left) return '';
  return left === 1 ? '. Queda 1 intento' : `. Quedan ${left} intentos`;
}

export const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

export const sizeText = (bytes: number) =>
  bytes < 1_000_000
    ? `${Math.max(1, Math.round(bytes / 1_000))} kB`
    : `${(bytes / 1_000_000).toFixed(1).replace('.', ',')} MB`;

export function since(value: string | Date, now = new Date()) {
  const date = new Date(value);
  const hour = time.format(date);
  const oneOClock = date.getHours() === 1;
  return relativeDay(value, now) === 'hoy'
    ? `desde ${oneOClock ? 'la' : 'las'} ${hour}`
    : `desde el ${relativeDay(value, now)}, ${hour}`.replace('el ayer', 'ayer');
}

export function elapsed(value: string | Date, now = new Date()) {
  const minutes = Math.floor((now.getTime() - new Date(value).getTime()) / 60_000);
  if (minutes < 1) return 'Ahora mismo';
  return minutes < 60 ? `Hace ${minutes} min` : displayName(relativeTime(value, now));
}

const time = new Intl.DateTimeFormat('es', { hour: '2-digit', minute: '2-digit' });
const day = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short' });
const dayOfAnotherYear = new Intl.DateTimeFormat('es', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

export function relativeDay(value: string | Date, now = new Date()) {
  const date = new Date(value);
  const startOf = (moment: Date) =>
    Date.UTC(moment.getFullYear(), moment.getMonth(), moment.getDate());
  const daysAgo = (startOf(now) - startOf(date)) / 86_400_000;
  if (daysAgo === 0) return 'hoy';
  if (daysAgo === 1) return 'ayer';
  if (daysAgo === -1) return 'mañana';
  return (date.getFullYear() === now.getFullYear() ? day : dayOfAnotherYear).format(date);
}

export const fullDay = (value: string | Date) => dayOfAnotherYear.format(new Date(value));

/** The day as it goes after a verb: «Cambiada el 12 nov». */
export function onDay(value: string | Date, now = new Date()) {
  const day = relativeDay(value, now);
  return /^\d/.test(day) ? `el ${day}` : day;
}

export function relativeTime(value: string | Date, now = new Date()) {
  return `${relativeDay(value, now)}, ${time.format(new Date(value))}`;
}

/** The moment as it goes after a verb: «Creada el 24 dic, 21:15». */
export function momentText(value: string | Date, now = new Date()) {
  const moment = relativeTime(value, now);
  return /^\d/.test(moment) ? `el ${moment}` : moment;
}
