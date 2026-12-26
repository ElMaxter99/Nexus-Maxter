import { Component, computed, input, output, signal } from '@angular/core';
import { Dialog } from '../ui/dialog';
import { EnvironmentTag } from '../ui/environment-tag';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { fullDate } from './schedule';

@Component({
  selector: 'nx-confirm-schedule',
  imports: [Dialog, EnvironmentTag, Field, Icon],
  template: `
    <nx-dialog label="Programar en PRO" (closed)="closed.emit()">
      <div class="spread">
        <h2>Programar en PRO</h2>
        <nx-environment-tag name="pro" />
      </div>
      <div class="release">
        <strong>{{ component() }}</strong>
        @if (!facts()) {
          <span class="release-change mono">
            @if (deployed(); as current) {
              <span class="muted">{{ current }}</span>
              <nx-icon name="chevron" [size]="14" />
            }
            <strong>{{ version() }}</strong>
          </span>
          <span>{{ moment() }}</span>
        }
      </div>
      @if (facts(); as pairs) {
        <dl class="pairs schedule-facts">
          @for (pair of pairs; track pair.label) {
            <div>
              <dt>{{ pair.label }}</dt>
              <dd>{{ pair.value }}</dd>
            </div>
          }
        </dl>
      }
      <form (submit)="$event.preventDefault(); confirm()">
        <nx-field label="Escribe PRO" [mono]="true" [focused]="true" [(value)]="typed" />
        <div class="actions">
          <button class="button" type="button" (click)="closed.emit()">Cancelar</button>
          <button class="button primary grow" type="submit" [disabled]="!valid()">Programar</button>
        </div>
      </form>
    </nx-dialog>
  `,
})
export class ConfirmSchedule {
  readonly component = input.required<string>();
  readonly deployed = input.required<string | null>();
  readonly version = input.required<string>();
  readonly date = input.required<string>();
  readonly time = input.required<string>();
  /** What is known of a version that does not exist yet. */
  readonly facts = input<{ label: string; value: string }[]>();
  readonly closed = output<void>();
  readonly confirmed = output<string>();
  protected readonly typed = signal('');
  protected readonly valid = computed(() => this.typed().trim() === 'PRO');
  protected readonly moment = computed(() => fullDate(this.date(), this.time()));

  protected confirm() {
    if (this.valid()) this.confirmed.emit('PRO');
  }
}
