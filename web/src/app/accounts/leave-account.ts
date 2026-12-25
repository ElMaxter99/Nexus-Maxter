import { Component, computed, inject, output, signal } from '@angular/core';
import { Accounts } from '../core/accounts';
import { SessionStore } from '../core/session';
import { displayName, problemText } from '../core/text';
import { Toasts } from '../core/toasts';
import { Dialog } from '../ui/dialog';

@Component({
  selector: 'nx-leave-account',
  imports: [Dialog],
  template: `
    <nx-dialog [label]="title" (closed)="dismissed.emit()">
      <h2>{{ title }}</h2>
      <div class="stack tight">
        <div class="actions">
          <button class="button" type="button" (click)="dismissed.emit()">Cancelar</button>
          <button class="button primary grow" type="button" [disabled]="busy()" (click)="leave()">
            Salir
          </button>
        </div>
        <button class="button ghost wide" type="button" [disabled]="busy()" (click)="leaveAll()">
          {{ everyone() }}
        </button>
      </div>
    </nx-dialog>
  `,
})
export class LeaveAccount {
  readonly dismissed = output<void>();
  private readonly session = inject(SessionStore);
  private readonly accounts = inject(Accounts);
  private readonly toasts = inject(Toasts);
  protected readonly busy = signal(false);
  protected readonly title = `¿Salir de ${displayName(this.accounts.current() ?? '')}?`;
  protected readonly everyone = computed(() =>
    this.accounts.known().length === 2 ? 'Salir de las dos cuentas' : 'Salir de todas las cuentas',
  );

  protected leave() {
    return this.run(() => this.session.leave());
  }

  protected leaveAll() {
    return this.run(() => this.session.leaveAll());
  }

  private async run(action: () => Promise<void>) {
    this.busy.set(true);
    try {
      await action();
    } catch (error) {
      this.toasts.show(problemText(error), 'bad');
      this.dismissed.emit();
    }
  }
}
