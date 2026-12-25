import type { Role } from '../core/session';
import { displayName, plural, relativeTime } from '../core/text';

type User = {
  id: string;
  username: string;
  email: string | null;
  role: Role;
  status: 'invited' | 'active' | 'disabled';
  secondFactor: 'app' | 'email' | null;
  lastAccessAt: string | null;
};

export type UserSummary = User & { mustChangePassword: boolean; sessions: number };

export type UserDetails = User & {
  createdAt: string;
  password?: { changedAt: string; expiresAt: string | null; mustChange: boolean };
  passkeys: number;
  schedules: number;
};

export type UserSession = { id: string; device: string; place: string | null; lastSeenAt: string };

export const statusBadges = {
  active: { kind: 'ok', icon: 'check', label: 'Activo' },
  invited: { kind: 'wait', icon: 'mail', label: 'Invitado' },
  disabled: { kind: 'off', icon: 'pause', label: 'Suspendido' },
} as const;

export const roleNames = { user: 'Usuario', superadmin: 'Superadmin' } as const;

export const sessionsText = (total: number) => plural(total, 'sesión', 'sesiones');

export function lastAccessText({ lastAccessAt }: User) {
  return lastAccessAt ? displayName(relativeTime(lastAccessAt)) : 'Nunca';
}

export const closeTheirSessions = (total: number) =>
  total === 1 ? 'Cerrar su sesión' : `Cerrar sus ${total} sesiones`;
