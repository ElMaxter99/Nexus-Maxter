import { Component, computed, input, linkedSignal, output } from '@angular/core';
import { Dialog } from '../ui/dialog';
import { Field } from '../ui/field';
import { SubmitButton } from '../ui/submit-button';
import type { NexusRules } from './rules';

type Hours = Pick<NexusRules, 'closesAt' | 'opensAt'>;

@Component({
  selector: 'nx-rule-hours',
  imports: [Dialog, Field, SubmitButton],
  template: `
    <nx-dialog label="Sin desplegar" (closed)="closed.emit()">
      <h2>Sin desplegar</h2>
      <form (submit)="$event.preventDefault(); save()">
        <div class="halves">
          <nx-field label="Desde" kind="time" [(value)]="closesAt" [disabled]="busy()" />
          <nx-field
            label="Hasta"
            kind="time"
            [(value)]="opensAt"
            [error]="isSame() ? 'Distinta de las ' + closesAt() : undefined"
            [disabled]="busy()"
          />
        </div>
        <div class="actions">
          <button class="button" type="button" (click)="closed.emit()">Cancelar</button>
          <button
            nxSubmit
            class="grow"
            busyLabel="Guardando"
            [busy]="busy()"
            [disabled]="!valid()"
          >
            Guardar
          </button>
        </div>
      </form>
    </nx-dialog>
  `,
})
export class RuleHours {
  readonly rules = input.required<Hours>();
  readonly busy = input(false);
  readonly saved = output<Hours>();
  readonly closed = output<void>();

  protected readonly closesAt = linkedSignal(() => this.rules().closesAt);
  protected readonly opensAt = linkedSignal(() => this.rules().opensAt);
  protected readonly isSame = computed(
    () => !!this.closesAt() && this.closesAt() === this.opensAt(),
  );
  protected readonly valid = computed(
    () => !!this.closesAt() && !!this.opensAt() && !this.isSame(),
  );

  protected save() {
    if (this.valid()) this.saved.emit({ closesAt: this.closesAt(), opensAt: this.opensAt() });
  }
}
