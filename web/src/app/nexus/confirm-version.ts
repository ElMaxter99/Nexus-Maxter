import { Component, input, output } from '@angular/core';
import type { ReleaseNotes } from '../deploy/deployment';
import { Dialog } from '../ui/dialog';
import { Icon } from '../ui/icon';
import { SubmitButton } from '../ui/submit-button';
import { VersionNotes } from './version-notes';

export type VersionChange = {
  action: 'Actualizar' | 'Desplegar' | 'Crear y desplegar' | 'Volver';
  version: string;
  migrations: number;
  reversible: boolean;
  removed?: ReleaseNotes | null;
  /** It waits for the CI instead of starting now. */
  waits?: boolean;
};

@Component({
  selector: 'nx-confirm-version',
  imports: [Dialog, Icon, SubmitButton, VersionNotes],
  template: `
    @let next = change();
    <nx-dialog [label]="title()" (closed)="closed.emit()">
      <form (submit)="$event.preventDefault(); confirmed.emit()">
        <h2>{{ title() }}</h2>
        <dl class="data">
          @if (next.waits) {
            <div>
              <dt>Cuándo</dt>
              <dd>Al pasar la CI</dd>
            </div>
          }
          <div>
            <dt>Ahora</dt>
            <dd>{{ from() }}</dd>
          </div>
          <div>
            <dt>Base de datos</dt>
            <dd>{{ databaseText(next.migrations) }}</dd>
          </div>
          @if (next.action !== 'Volver') {
            <div>
              <dt>Vuelta atrás</dt>
              <dd [class.danger-text]="!next.reversible">
                {{ next.reversible ? 'Disponible' : 'No disponible' }}
              </dd>
            </div>
            <div>
              <dt>Duración</dt>
              <dd>Unos 3 minutos</dd>
            </div>
          }
        </dl>
        @if (next.removed) {
          <div class="stack tight">
            <h3 class="muted small-heading">Se quita</h3>
            <nx-version-notes [notes]="next.removed" />
          </div>
        }
        <div class="actions">
          <button class="button" type="button" [disabled]="busy()" (click)="closed.emit()">
            Cancelar
          </button>
          <button
            nxSubmit
            class="grow"
            busyLabel="Lanzando"
            [class.danger]="next.action === 'Volver'"
            [busy]="busy()"
          >
            @if (next.waits) {
              <nx-icon name="clock" [size]="18" />
              Programar
            } @else {
              {{ next.action === 'Volver' ? 'Volver a ' + next.version : next.action }}
            }
          </button>
        </div>
      </form>
    </nx-dialog>
  `,
})
export class ConfirmVersion {
  readonly from = input.required<string>();
  readonly change = input.required<VersionChange>();
  readonly busy = input(false);
  readonly confirmed = output<void>();
  readonly closed = output<void>();
  protected readonly databaseText = databaseText;

  protected title() {
    const { action, version } = this.change();
    return `¿${action}${action === 'Actualizar' || action === 'Volver' ? ' a' : ''} ${version}?`;
  }
}

export const databaseText = (migrations: number) => {
  if (migrations === 0) return 'No cambia';
  return migrations === 1 ? '1 cambio' : `${migrations} cambios`;
};
