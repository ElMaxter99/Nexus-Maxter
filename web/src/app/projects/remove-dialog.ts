import { Component, inject, input, output, signal } from '@angular/core';
import { Api } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { problemText } from '../core/text';
import { Toasts } from '../core/toasts';
import { Dialog } from '../ui/dialog';
import { Icon } from '../ui/icon';

@Component({
  selector: 'nx-remove-dialog',
  imports: [Dialog, Icon],
  template: `
    <nx-dialog [label]="'Quitar ' + name()" (closed)="closed.emit()">
      <h2>¿Quitar {{ name() }}?</h2>
      <p class="muted">{{ consequence() }}</p>
      <div class="actions">
        <button class="button" type="button" [disabled]="busy()" (click)="closed.emit()">
          Cancelar
        </button>
        <button class="button danger grow" type="button" [disabled]="busy()" (click)="remove()">
          @if (busy()) {
            <nx-icon name="spinner" [size]="18" />
          }
          Quitar
        </button>
      </div>
    </nx-dialog>
  `,
})
export class RemoveDialog {
  private readonly api = inject(Api);
  private readonly confirmation = inject(Confirmation);
  private readonly toasts = inject(Toasts);
  readonly name = input.required<string>();
  readonly consequence = input.required<string>();
  readonly path = input.required<string>();
  readonly removed = output<void>();
  readonly closed = output<void>();
  protected readonly busy = signal(false);

  protected async remove() {
    this.busy.set(true);
    try {
      const outcome = await this.confirmation.guard(() => this.api.delete(this.path()));
      if (outcome !== cancelled) this.removed.emit();
    } catch (error) {
      this.toasts.show(problemText(error), 'bad');
      this.closed.emit();
    } finally {
      this.busy.set(false);
    }
  }
}
