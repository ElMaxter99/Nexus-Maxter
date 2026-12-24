import type { FactorMethod, Role } from '../core/session';

export type AccountDetails = {
  username: string;
  email: string | null;
  role: Role;
  secondFactor: 'app' | 'email' | null;
  passwordChangedAt: string | null;
  recoveryCodesLeft: number;
  passkeys: number;
  recentlyVerified: boolean;
  confirmationMethods: FactorMethod[];
};

export type OpenSession = {
  id: string;
  device: string;
  place: string | null;
  lastSeenAt: string;
  current: boolean;
};
