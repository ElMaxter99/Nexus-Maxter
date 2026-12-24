import { Component, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Confirmation } from '../core/confirmation';
import { SessionStore } from '../core/session';
import { Icon } from '../ui/icon';
import type { IconName } from '../ui/icons';
import { Chrome } from './chrome';
import { ConfirmIdentity } from './confirm-identity';

type Destination = { path: string; label: string; icon: IconName };

const destinations: Record<'user' | 'superadmin', Destination[]> = {
  user: [
    { path: '/schedules', label: 'Programados', icon: 'clock' },
    { path: '/account', label: 'Ajustes', icon: 'gear' },
  ],
  superadmin: [
    { path: '/users', label: 'Usuarios', icon: 'users' },
    { path: '/mail', label: 'Correo', icon: 'mail' },
    { path: '/account', label: 'Cuenta', icon: 'user' },
  ],
};

@Component({
  imports: [ConfirmIdentity, Icon, RouterLink, RouterLinkActive, RouterOutlet],
  template: `
    <div class="shell">
      <nav class="nav" [class.focused-task]="chrome.focusedTask()" aria-label="Principal">
        <span class="nav-brand">
          <span class="logo"><nx-icon name="logo" [size]="19" [weight]="2.5" /></span>
          Nexus
        </span>
        @for (destination of destinations(); track destination.path) {
          <a [routerLink]="destination.path" routerLinkActive ariaCurrentWhenActive="page">
            <nx-icon [name]="destination.icon" [size]="21" />
            {{ destination.label }}
          </a>
        }
      </nav>
      <main class="shell-content"><router-outlet /></main>
    </div>
    @if (confirmation.open()) {
      <nx-confirm-identity />
    }
  `,
})
export class Shell {
  private readonly session = inject(SessionStore);
  protected readonly chrome = inject(Chrome);
  protected readonly confirmation = inject(Confirmation);
  protected readonly destinations = computed(
    () => destinations[this.session.current()?.user.role ?? 'user'],
  );
}
