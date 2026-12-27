import { Component, output } from '@angular/core';
import { Dialog } from '../ui/dialog';
import { Icon } from '../ui/icon';
import { AccountList } from './account-list';

@Component({
  selector: 'nx-account-sheet',
  imports: [AccountList, Dialog, Icon],
  template: `
    <nx-dialog label="Cambiar de cuenta" [floating]="true" (closed)="closed.emit()">
      <header class="sheet-head phone-only">
        <h2>Cambiar de cuenta</h2>
        <button class="icon-button" type="button" aria-label="Cerrar" (click)="closed.emit()">
          <nx-icon name="close" />
        </button>
      </header>
      <nx-account-list (left)="closed.emit()" />
    </nx-dialog>
  `,
})
export class AccountSheet {
  readonly closed = output<void>();
}
