import { displayName, relativeTime } from '../core/text';
import type { IconName } from '../ui/icons';

export const kindNames = {
  alert: 'Aviso',
  code: 'Código',
  invitation: 'Invitación',
  password: 'Contraseña',
  test: 'Prueba',
} as const;

export const kindIcons: Record<keyof typeof kindNames, IconName> = {
  alert: 'warning',
  code: 'key',
  invitation: 'user',
  password: 'lock',
  test: 'flask',
};

export const mailBadges = {
  sent: { kind: 'ok', label: 'Enviado' },
  queued: { kind: 'wait', label: 'En cola' },
  failed: { kind: 'bad', label: 'Fallido' },
} as const;

export const reasonNames = {
  credentials: 'Clave no válida',
  sender: 'Remitente rechazado',
  recipient: 'Destinatario rechazado',
  quota: 'Límite diario agotado',
  encryption: 'Cifrado no admitido',
  unreachable: 'Proveedor sin respuesta',
  notConfigured: 'Correo sin configurar',
  unexpected: 'Envío rechazado',
} as const;

export type Reason = keyof typeof reasonNames;

export type SentMail = {
  id: string;
  user: { id: string; username: string } | null;
  recipient: string;
  kind: keyof typeof kindNames;
  subject: string;
  status: keyof typeof mailBadges;
  reason: Reason | null;
  createdAt: string;
};

export type MailPreview = {
  title: string;
  label?: 'pre' | 'pro' | 'npm';
  rows: { label: string; value: string; monospace?: boolean }[];
  log: { text: string; failed: boolean }[];
  hidesCode: boolean;
  button?: string;
};

export type MailDetails = SentMail & {
  sender: string | null;
  provider: 'resend' | 'smtp' | null;
  attempts: { at: string; reason: Reason | null }[];
  preview: MailPreview | null;
  canRetry: boolean;
};

export const whoOf = ({ user, recipient }: Pick<SentMail, 'user' | 'recipient'>) =>
  user?.username ?? recipient;

export const when = (date: string) => displayName(relativeTime(date));
