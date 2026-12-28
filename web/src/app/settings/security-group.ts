import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { AccountDetails } from '../account/account-details';
import { Api } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { plural, problemText, relativeDay } from '../core/text';
import { Toasts } from '../core/toasts';
import { Dialog } from '../ui/dialog';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { GroupHeading } from './group-heading';
import { NewCodes } from './new-codes';
import { SettingsData } from './settings-data';

@Component({
  imports: [Dialog, GroupHeading, Icon, LoadError, RouterLink],
  template: `
    <nx-group-heading label="Seguridad" />
    @if (data.account.value(); as account) {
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
            <button class="row" type="button" (click)="asking.set(true)">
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
    } @else if (data.account.failure()) {
      <nx-load-error (retry)="data.account.load()" />
    } @else {
      <span class="skeleton block" aria-busy="true"></span>
    }
    @if (asking()) {
      <nx-dialog label="Crear códigos nuevos" (closed)="asking.set(false)">
        <h2>¿Crear códigos nuevos?</h2>
        <p class="muted">Los que tienes ahora dejan de servir.</p>
        <div class="actions">
          <button class="button" type="button" (click)="asking.set(false)">Cancelar</button>
          <button class="button primary grow" type="button" (click)="renewCodes()">Crear</button>
        </div>
      </nx-dialog>
    }
  `,
})
export class SecurityGroup {
  private readonly api = inject(Api);
  private readonly confirmation = inject(Confirmation);
  private readonly toasts = inject(Toasts);
  private readonly newCodes = inject(NewCodes);
  protected readonly data = inject(SettingsData);
  protected readonly plural = plural;
  protected readonly asking = signal(false);

  protected passwordAge({ passwordChangedAt }: AccountDetails) {
    return passwordChangedAt ? `Cambiada ${relativeDay(passwordChangedAt)}` : 'Sin definir';
  }

  protected codesLeft({ recoveryCodesLeft }: AccountDetails) {
    return recoveryCodesLeft === 1 ? 'Queda 1' : `Quedan ${recoveryCodesLeft}`;
  }

  protected async renewCodes() {
    this.asking.set(false);
    try {
      const result = await this.confirmation.guard(() =>
        this.api.post<{ recoveryCodes: string[] }>('/account/recovery-codes'),
      );
      if (result !== cancelled) this.newCodes.show(result.recoveryCodes);
    } catch (error) {
      this.toasts.show(problemText(error), 'bad');
    }
  }
}
