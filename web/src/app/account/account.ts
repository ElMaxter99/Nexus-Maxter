import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { RecoveryCodes } from '../access/recovery-codes';
import { DeviceAccounts } from '../accounts/device-accounts';
import { LeaveAccount } from '../accounts/leave-account';
import { Accounts } from '../core/accounts';
import { Api } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { SessionStore } from '../core/session';
import { displayName, plural, problemText, relativeDay, relativeTime } from '../core/text';
import { ThemeStore, themes } from '../core/theme';
import { Toasts } from '../core/toasts';
import { version } from '../core/version';
import { NewVersion } from '../nexus/new-version';
import { Brand } from '../shell/brand';
import { Page } from '../shell/page';
import { Avatar } from '../ui/avatar';
import { Badge } from '../ui/badge';
import { Dialog } from '../ui/dialog';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Segments } from '../ui/segments';
import type { AccountDetails, OpenSession } from './account-details';
import { CloseSessions } from './close-sessions';

@Component({
  imports: [
    Avatar,
    Badge,
    Brand,
    CloseSessions,
    DeviceAccounts,
    Dialog,
    Icon,
    LeaveAccount,
    NgTemplateOutlet,
    LoadError,
    Page,
    RecoveryCodes,
    RouterLink,
    Segments,
  ],
  template: `
    @if (recoveryCodes(); as codes) {
      <nx-page heading="Códigos de recuperación" [form]="true" [task]="true">
        <nx-recovery-codes [codes]="codes" />
        <button foot class="button primary" type="button" (click)="codesSaved()">
          Los he guardado
        </button>
      </nx-page>
    } @else {
    <nx-page [heading]="admin ? 'Cuenta' : 'Tu cuenta'" [back]="admin ? undefined : settings">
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
        <ng-template #nexus>
          <h2>Nexus</h2>
          <ul class="list">
            <li>
              <a class="row" routerLink="/account/version">
                <span class="tile"><nx-icon name="logo" [size]="19" /></span>
                <span class="lines">
                  <span class="label-main">Versión</span>
                  <span class="label-sub">{{ version }}</span>
                </span>
                @if (newVersion.found(); as found) {
                  <nx-badge kind="new">{{ found }}</nx-badge>
                }
                <nx-icon class="chevron" name="chevron" [size]="18" />
              </a>
            </li>
          </ul>
        </ng-template>
        <div class="columns">
          <section class="column">
            <nx-device-accounts />
            @if (admin) {
              <div class="column phone-only">
                <ng-container [ngTemplateOutlet]="nexus" />
              </div>
            }
            <h2>Seguridad</h2>
            <ul class="list">
              <li>
                <a class="row" routerLink="/account/password">
                  <span class="tile"><nx-icon name="lock" [size]="19" /></span>
                  <span class="lines">
                    <span class="label-main">Contraseña</span>
                    <span class="label-sub">{{ passwordAge(account) }}</span>
                  </span>
                  <nx-icon class="chevron" name="chevron" [size]="18" />
                </a>
              </li>
              <li>
                <a class="row" routerLink="/account/passkeys">
                  <span class="tile"><nx-icon name="passkey" [size]="19" /></span>
                  <span class="lines">
                    <span class="label-main">Passkeys</span>
                    <span class="label-sub">
                      {{ account.passkeys ? plural(account.passkeys, 'guardada', 'guardadas') : 'Ninguna' }}
                    </span>
                  </span>
                  <nx-icon class="chevron" name="chevron" [size]="18" />
                </a>
              </li>
              <li>
                <a class="row" routerLink="/account/app">
                  <span class="tile"><nx-icon name="shield" [size]="19" /></span>
                  <span class="lines">
                    <span class="label-main">App de autenticación</span>
                    <span class="label-sub">
                      {{ account.secondFactor === 'app' ? 'Activada' : 'Sin activar' }}
                    </span>
                  </span>
                  <nx-icon class="chevron" name="chevron" [size]="18" />
                </a>
              </li>
              @if (account.secondFactor === 'app') {
                <li>
                  <button class="row" type="button" (click)="askingForCodes.set(true)">
                    <span class="tile"><nx-icon name="key" [size]="19" /></span>
                    <span class="lines">
                      <span class="label-main">Códigos de recuperación</span>
                      <span class="label-sub">{{ codesLeft(account) }}</span>
                    </span>
                    <nx-icon class="chevron" name="chevron" [size]="18" />
                  </button>
                </li>
              }
            </ul>
          </section>
          <div class="column">
            @if (admin) {
              <section class="wide-block">
                <ng-container [ngTemplateOutlet]="nexus" />
              </section>
            }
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
                Salir
              </button>
            </section>
            @if (admin) {
              <section class="column">
                <h2>Tema</h2>
                <nx-segments
                  label="Tema"
                  [options]="themes"
                  [value]="theme.current()"
                  (valueChange)="theme.choose($event)"
                />
              </section>
            }
          </div>
        </div>
      } @else if (data.failure()) {
        <nx-load-error (retry)="data.load()" />
      } @else {
        <span class="skeleton identity"></span>
        <div class="columns" aria-busy="true">
          <div class="column">
            <span class="skeleton heading"></span>
            <span class="skeleton block"></span>
          </div>
          <div class="column">
            <span class="skeleton heading"></span>
            <span class="skeleton half-block"></span>
          </div>
        </div>
      }
      @if (admin) {
        <nx-brand class="page-brand" />
      }
    </nx-page>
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
    @if (askingForCodes()) {
      <nx-dialog label="Crear códigos nuevos" (closed)="askingForCodes.set(false)">
        <h2>¿Crear códigos nuevos?</h2>
        <p class="muted">Los que tienes ahora dejan de servir.</p>
        <div class="actions">
          <button class="button" type="button" (click)="askingForCodes.set(false)">Cancelar</button>
          <button class="button primary grow" type="button" (click)="renewCodes()">Crear</button>
        </div>
      </nx-dialog>
    }
  `,
})
export class Account {
  private readonly api = inject(Api);
  private readonly session = inject(SessionStore);
  private readonly accounts = inject(Accounts);
  private readonly confirmation = inject(Confirmation);
  private readonly toasts = inject(Toasts);
  protected readonly theme = inject(ThemeStore);
  protected readonly themes = themes;
  protected readonly settings = { path: '/settings', label: 'Ajustes' };
  protected readonly displayName = displayName;
  protected readonly version = version;
  protected readonly newVersion = inject(NewVersion);
  protected readonly plural = plural;
  protected readonly admin = this.session.current()?.user.role === 'superadmin';
  protected readonly closing = signal<OpenSession | 'others' | null>(null);
  protected readonly choosingExit = signal(false);
  protected readonly leaving = signal(false);
  protected readonly askingForCodes = signal(false);
  protected readonly recoveryCodes = signal<string[] | undefined>(undefined);

  protected readonly data = createLoader(async () => {
    const [account, sessions] = await Promise.all([
      this.api.get<AccountDetails>('/account'),
      this.api.get<OpenSession[]>('/account/sessions'),
    ]);
    return { ...account, sessions };
  });
  protected readonly sessions = computed(() =>
    [...(this.data.value()?.sessions ?? [])].sort(
      (one, other) =>
        Number(other.current) - Number(one.current) ||
        other.lastSeenAt.localeCompare(one.lastSeenAt),
    ),
  );

  protected passwordAge({ passwordChangedAt }: AccountDetails) {
    return passwordChangedAt ? `Cambiada ${relativeDay(passwordChangedAt)}` : 'Sin definir';
  }

  protected codesLeft({ recoveryCodesLeft }: AccountDetails) {
    return recoveryCodesLeft === 1 ? 'Queda 1' : `Quedan ${recoveryCodesLeft}`;
  }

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

  protected async renewCodes() {
    this.askingForCodes.set(false);
    try {
      const result = await this.confirmation.guard(() =>
        this.api.post<{ recoveryCodes: string[] }>('/account/recovery-codes'),
      );
      if (result !== cancelled) this.recoveryCodes.set(result.recoveryCodes);
    } catch (error) {
      this.toasts.show(problemText(error), 'bad');
    }
  }

  protected codesSaved() {
    this.recoveryCodes.set(undefined);
    void this.data.load();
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
