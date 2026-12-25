import { Component, input, output, signal } from '@angular/core';
import { Dialog } from '../ui/dialog';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { NeedsConnection } from '../ui/needs-connection';
import { SubmitButton } from '../ui/submit-button';

@Component({
  selector: 'nx-confirm-pro',
  imports: [NeedsConnection, Dialog, Field, Icon, SubmitButton],
  template: `
    <nx-dialog [label]="heading()" (closed)="closed.emit()">
      <form (submit)="$event.preventDefault(); confirmed.emit()">
        <div class="identity-row">
          <h2 class="lines">{{ heading() }}</h2>
          <button class="icon-button" type="button" aria-label="Cerrar" (click)="closed.emit()">
            <nx-icon name="close" [size]="22" />
          </button>
        </div>
        <p class="from-to mono">
          @if (from()) {
            <span class="muted">{{ from() }}</span>
            <nx-icon name="chevron" [size]="16" />
          }
          <strong>{{ to() }}</strong>
        </p>
        <nx-field label="Escribe PRO" [focused]="true" [mono]="true" [(value)]="typed" />
        <button nxNeedsConnection nxSubmit busyLabel="Lanzando" [busy]="busy()" [disabled]="typed().trim() !== 'PRO'">
          {{ action() }}
        </button>
      </form>
    </nx-dialog>
  `,
})
export class ConfirmPro {
  readonly heading = input('Desplegar en PRO');
  readonly action = input('Desplegar en PRO');
  readonly from = input<string>();
  readonly to = input.required<string>();
  readonly busy = input(false);
  readonly confirmed = output<void>();
  readonly closed = output<void>();
  protected readonly typed = signal('');
}
