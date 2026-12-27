import { Component, computed, inject, signal } from '@angular/core';
import { type Account, Accounts } from '../core/accounts';
import { displayName, problemText } from '../core/text';
import { Toasts } from '../core/toasts';
import { Dialog } from '../ui/dialog';
import { AccountList } from './account-list';

@Component({
  selector: 'nx-device-accounts',
  host: { class: 'column' },
  imports: [AccountList, Dialog],
  template: `
    <header class="column-head">
      <h2>{{ editing() ? 'Quitar cuentas' : hasOthers() ? 'Cambiar de cuenta' : 'Cuentas en este dispositivo' }}</h2>
      @if (hasOthers()) {
        <button
          class="button ghost"
          type="button"
          [attr.aria-label]="editing() ? 'Listo, terminar de quitar cuentas' : 'Editar las cuentas'"
          (click)="editing.set(!editing())"
        >
          {{ editing() ? 'Listo' : 'Editar' }}
        </button>
      }
    </header>
    <nx-account-list [card]="true" [editing]="editing()" (removing)="removing.set($event)" />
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
  private readonly accounts = inject(Accounts);
  protected readonly hasOthers = computed(() => this.accounts.others().length > 0);
  protected readonly editing = signal(false);
  protected readonly displayName = displayName;
  protected readonly removing = signal<Account | undefined>(undefined);
  protected readonly busy = signal(false);

  protected async remove(account: Account) {
    this.busy.set(true);
    try {
      await this.accounts.remove(account.username);
      if (!this.hasOthers()) this.editing.set(false);
      this.toasts.greet(`${displayName(account.username)} quitada`, account);
    } catch (error) {
      this.toasts.show(problemText(error), 'bad');
    } finally {
      this.busy.set(false);
      this.removing.set(undefined);
    }
  }
}
