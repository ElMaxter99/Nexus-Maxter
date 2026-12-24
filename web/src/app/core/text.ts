import { ApiProblem } from './api';

export function displayName(username: string) {
  return username.charAt(0).toUpperCase() + username.slice(1);
}

const messages: Partial<Record<string, string>> = {
  emailTaken: 'Ya hay un usuario con ese correo',
  invalidCredentials: 'Usuario o contraseña incorrectos',
  invalidRequest: 'Revisa los datos',
  mailNotConfigured: 'Falta configurar el correo',
  offline: 'Sin conexión con Nexus',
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

export function problemText(error: unknown, mailer = 'El correo') {
  if (!(error instanceof ApiProblem)) return 'Algo ha fallado';
  const { attemptsLeft, reason } = error.details;
  if (error.code === 'invalidCode') {
    if (!attemptsLeft) return 'Código incorrecto';
    return `Código incorrecto. ${attemptsLeft === 1 ? 'Queda 1 intento' : `Quedan ${attemptsLeft} intentos`}`;
  }
  if (error.code === 'mailRejected') {
    return `${mailer} ${mailReasons[reason ?? ''] ?? 'rechaza el envío'}`;
  }
  return messages[error.code] ?? 'Algo ha fallado';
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
  return (date.getFullYear() === now.getFullYear() ? day : dayOfAnotherYear).format(date);
}

export function relativeTime(value: string | Date, now = new Date()) {
  return `${relativeDay(value, now)}, ${time.format(new Date(value))}`;
}
