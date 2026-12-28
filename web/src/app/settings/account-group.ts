import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { OpenSession } from '../account/account-details';
import { CloseSessions } from '../account/close-sessions';
import { DeviceAccounts } from '../accounts/device-accounts';
import { LeaveAccount } from '../accounts/leave-account';
import { Accounts } from '../core/accounts';
import { SessionStore } from '../core/session';
import { displayName, plural, problemText, relativeTime } from '../core/text';
import { Toasts } from '../core/toasts';
import { Avatar } from '../ui/avatar';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { GroupHeading } from './group-heading';
import { SettingsData } from './settings-data';

@Component({
  selector: 'nx-account-group',
  imports: [
    Avatar,
    Badge,
    CloseSessions,
    DeviceAccounts,
    GroupHeading,
    Icon,
    LeaveAccount,
    LoadError,
    RouterLink,
  ],
  template: `
    <nx-group-heading label="Cuenta" />
    @if (data.value(); as account) {
      <div class="card">
        <div class="identity-row">
          <nx-avatar [account]="account" [size]="44" />
          <span class="lines">
            <span class="label-main">{{ displayName(account.username) }}</span>
            <span class="label-sub">{{ account.email }}</span>
          </span>
          @if (admin) {
            <span class="role">Superadmin</span>
          }
        </div>
      </div>
      <nx-device-accounts />
      <section class="column">
        <div class="column-head">
          <h2>Sesiones</h2>
          @if (sessions().length > 2) {
            <button class="button ghost" type="button" (click)="closing.set('others')">
              Cerrar las demás
            </button>
          }
        </div>
        <ul class="list">
          <li class="phone-only">
            <a class="row" routerLink="/account/scan">
              <span class="tile"><nx-icon name="qr" [size]="19" /></span>
              <span class="lines">
                <span class="label-main">Entrar en un ordenador</span>
                <span class="label-sub">Escanear QR</span>
              </span>
              <nx-icon class="chevron" name="chevron" [size]="18" />
            </a>
          </li>
          @for (session of sessions(); track session.id) {
            <li class="row">
              <span class="tile">
                <nx-icon [name]="isPhone(session) ? 'phone' : 'laptop'" [size]="19" />
              </span>
              <span class="lines">
                <span class="label-main">{{ session.device }}</span>
                <span class="label-sub">{{ describe(session) }}</span>
              </span>
              @if (session.current) {
                <nx-badge kind="ok">Esta</nx-badge>
              } @else {
                <button
                  class="button ghost"
                  type="button"
                  [attr.aria-label]="'Cerrar ' + session.device"
                  (click)="closing.set(session)"
                >
                  Cerrar
                </button>
              }
            </li>
          }
        </ul>
        <button class="button wide" type="button" [disabled]="leaving()" (click)="askToLeave()">
          <nx-icon name="signOut" [size]="18" />
          Salir
        </button>
      </section>
    } @else if (data.failure()) {
      <nx-load-error (retry)="data.load()" />
    } @else {
      <div class="column" aria-busy="true">
        <span class="skeleton identity"></span>
        <span class="skeleton heading"></span>
        <span class="skeleton block"></span>
      </div>
    }
    @if (closing(); as target) {
      <nx-close-sessions
        [session]="target === 'others' ? undefined : target"
        [others]="sessions().length - 1"
        [hasPasskeys]="!!data.value()?.passkeys"
        [whenClosed]="forgetClosed(target)"
        (dismissed)="closing.set(null)"
      />
    }
    @if (choosingExit()) {
      <nx-leave-account (dismissed)="choosingExit.set(false)" />
    }
  `,
})
export class AccountGroup {
  private readonly session = inject(SessionStore);
  private readonly accounts = inject(Accounts);
  private readonly toasts = inject(Toasts);
  private readonly settings = inject(SettingsData);
  protected readonly displayName = displayName;
  protected readonly admin = this.settings.admin;
  protected readonly data = this.settings.account;
  protected readonly closing = signal<OpenSession | 'others' | null>(null);
  protected readonly choosingExit = signal(false);
  protected readonly leaving = signal(false);

  protected readonly sessions = computed(() =>
    [...(this.data.value()?.sessions ?? [])].sort(
      (one, other) =>
        Number(other.current) - Number(one.current) ||
        other.lastSeenAt.localeCompare(one.lastSeenAt),
    ),
  );

  protected isPhone(session: OpenSession) {
    return /iPhone|iPad|Android/.test(session.device);
  }

  protected describe({ place, lastSeenAt, current }: OpenSession) {
    const when = current ? 'ahora' : relativeTime(lastSeenAt);
    return place ? `${place} · ${when}` : when.charAt(0).toUpperCase() + when.slice(1);
  }

  protected forgetClosed(target: OpenSession | 'others') {
    return (closed: number) => {
      const account = this.data.value();
      if (account) {
        const sessions = account.sessions.filter(
          ({ id, current }) => current || (target !== 'others' && id !== target.id),
        );
        this.data.set({ ...account, sessions });
      }
      this.closing.set(null);
      this.toasts.show(
        target === 'others'
          ? plural(closed, 'sesión cerrada', 'sesiones cerradas')
          : `Sesión de ${target.device.split(',')[0]} cerrada`,
      );
    };
  }

  protected askToLeave() {
    if (this.accounts.others().length) this.choosingExit.set(true);
    else void this.leave();
  }

  private async leave() {
    this.leaving.set(true);
    try {
      await this.session.leave();
    } catch (error) {
      this.leaving.set(false);
      this.toasts.show(problemText(error), 'bad');
    }
  }
}
