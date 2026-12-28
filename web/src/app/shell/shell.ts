import { Component, computed, effect, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { AccountButton } from '../accounts/account-button';
import { AccountSheet } from '../accounts/account-sheet';
import { Accounts } from '../core/accounts';
import { Confirmation } from '../core/confirmation';
import { SessionStore } from '../core/session';
import { NewVersion } from '../nexus/new-version';
import { Icon } from '../ui/icon';
import type { IconName } from '../ui/icons';
import { Brand } from './brand';
import { Chrome } from './chrome';
import { ConfirmIdentity } from './confirm-identity';

type Destination = { path: string; label: string; icon: IconName; sections?: string[] };

const destinations: Record<'user' | 'superadmin', Destination[]> = {
  user: [
    {
      path: '/projects',
      label: 'Proyectos',
      icon: 'package',
      sections: ['/components', '/operations'],
    },
    { path: '/schedules', label: 'Programados', icon: 'clock' },
    { path: '/libraries', label: 'Librerías', icon: 'books' },
    {
      path: '/settings',
      label: 'Ajustes',
      icon: 'gear',
      sections: ['/account', '/connect'],
    },
  ],
  superadmin: [
    { path: '/users', label: 'Usuarios', icon: 'users' },
    { path: '/integrations', label: 'Integraciones', icon: 'external' },
    { path: '/audit', label: 'Auditoría', icon: 'audit' },
    { path: '/nexus', label: 'Nexus', icon: 'soldier' },
    { path: '/settings', label: 'Ajustes', icon: 'gear', sections: ['/account'] },
  ],
};

@Component({
  imports: [AccountButton, AccountSheet, Brand, ConfirmIdentity, Icon, RouterLink, RouterOutlet],
  template: `
    <div class="shell">
      <nav class="nav" [class.focused-task]="chrome.focusedTask()" aria-label="Principal">
        <nx-brand class="nav-brand" [linked]="admin()" />
        @for (destination of destinations(); track destination.path) {
          <a [routerLink]="destination.path" [attr.aria-current]="isCurrent(destination) ? 'page' : null">
            <span class="nav-icon">
              <nx-icon [name]="destination.icon" [size]="21" />
              @if (destination.path === '/nexus' && newVersion.found()) {
                <span class="nav-mark" role="img" aria-label="Versión nueva"></span>
              }
            </span>
            {{ destination.label }}
          </a>
        }
        <nx-account-button class="wide-only" [named]="true" />
      </nav>
      <main class="shell-content"><router-outlet /></main>
    </div>
    @if (chrome.choosingAccount()) {
      <nx-account-sheet (closed)="chrome.choosingAccount.set(false)" />
    }
    @if (confirmation.open()) {
      <nx-confirm-identity />
    }
  `,
})
export class Shell {
  private readonly session = inject(SessionStore);
  protected readonly chrome = inject(Chrome);
  protected readonly confirmation = inject(Confirmation);
  protected readonly newVersion = inject(NewVersion);
  protected readonly admin = computed(() => this.session.current()?.user.role === 'superadmin');
  protected readonly destinations = computed(
    () => destinations[this.session.current()?.user.role ?? 'user'],
  );

  private readonly router = inject(Router);
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map((event) => event.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );

  constructor() {
    inject(Accounts).stopAdding();
    effect(() => {
      if (this.admin()) void this.newVersion.find();
    });
  }

  protected isCurrent({ path, sections = [] }: Destination) {
    const place = this.chrome.section() ?? this.url();
    return [path, ...sections].some((section) => place.startsWith(section));
  }
}
