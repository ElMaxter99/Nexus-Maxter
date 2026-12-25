import { Component, inject, signal } from '@angular/core';
import { type Account, Accounts } from '../core/accounts';
import { displayName, problemText } from '../core/text';
import { Toasts } from '../core/toasts';
import { Avatar } from '../ui/avatar';
import { Badge } from '../ui/badge';
import { Dialog } from '../ui/dialog';
import { Icon } from '../ui/icon';
import { NeedsConnection } from '../ui/needs-connection';
import { roleNames } from './role-names';

@Component({
  selector: 'nx-device-accounts',
  host: { class: 'column' },
  imports: [Avatar, Badge, Dialog, Icon, NeedsConnection],
  template: `
    <h2>Cuentas en este dispositivo</h2>
    <ul class="list">
      @for (account of accounts.known(); track account.username) {
        @let state = accounts.stateOf(account);
        <li class="row">
          <nx-avatar [account]="account" [size]="36" />
          <span class="lines">
            <span class="label-main">{{ displayName(account.username) }}</span>
            <span class="label-sub" [class.overdue]="state === 'expired'">
              {{ state === 'expired' ? 'Sesión caducada' : roleNames[account.role] }}
            </span>
          </span>
          @if (state === 'current') {
            <nx-badge kind="ok">Esta</nx-badge>
          } @else {
            <button
              class="button ghost"
              type="button"
              [attr.aria-label]="'Quitar ' + displayName(account.username)"
              (click)="removing.set(account)"
            >
              Quitar
            </button>
          }
        </li>
      }
    </ul>
    <button nxNeedsConnection class="button wide" type="button" (click)="accounts.add()">
      <nx-icon name="plus" [size]="18" />
      Añadir cuenta
    </button>
    @if (removing(); as account) {
      <nx-dialog label="Quitar cuenta" (closed)="removing.set(undefined)">
        <h2>¿Quitar {{ displayName(account.username) }} de este dispositivo?</h2>
        <div class="actions">
          <button class="button" type="button" (click)="removing.set(undefined)">Cancelar</button>
          <button
            class="button primary grow"
            type="button"
            [disabled]="busy()"
            (click)="remove(account)"
          >
            Quitar
          </button>
        </div>
      </nx-dialog>
    }
  `,
})
export class DeviceAccounts {
  private readonly toasts = inject(Toasts);
  protected readonly accounts = inject(Accounts);
  protected readonly displayName = displayName;
  protected readonly roleNames = roleNames;
  protected readonly removing = signal<Account | undefined>(undefined);
  protected readonly busy = signal(false);

  constructor() {
    void this.accounts.load().catch(() => undefined);
  }

  protected async remove(account: Account) {
    this.busy.set(true);
    try {
      await this.accounts.remove(account.username);
      this.toasts.greet(`${displayName(account.username)} quitada`, account);
    } catch (error) {
      this.toasts.show(problemText(error), 'bad');
    } finally {
      this.busy.set(false);
      this.removing.set(undefined);
    }
  }
}
