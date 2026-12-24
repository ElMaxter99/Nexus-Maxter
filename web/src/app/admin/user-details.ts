import type { Role } from '../core/session';

export type UserDetails = {
  id: string;
  username: string;
  email: string | null;
  role: Role;
  status: 'invited' | 'active' | 'disabled';
  secondFactor: 'app' | 'email' | null;
  lastAccessAt: string | null;
};

export const statusBadges = {
  active: { kind: 'ok', label: 'Activo' },
  invited: { kind: 'wait', label: 'Invitado' },
  disabled: { kind: 'off', label: 'Inactivo' },
} as const;

export const roleNames = { user: 'Usuario', superadmin: 'Superadmin' } as const;
