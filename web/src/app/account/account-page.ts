import { inject } from '@angular/core';
import { SessionStore } from '../core/session';

export function accountPage() {
  const admin = inject(SessionStore).current()?.user.role === 'superadmin';
  return { path: '/account', label: admin ? 'Cuenta' : 'Tu cuenta' };
}
