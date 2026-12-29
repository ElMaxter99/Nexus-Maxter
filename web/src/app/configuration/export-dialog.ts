import { Component, computed, input, output, signal } from '@angular/core';
import type { EnvironmentName } from '../projects/project-details';
import { Dialog } from '../ui/dialog';
import { EnvironmentTag } from '../ui/environment-tag';
import { Icon } from '../ui/icon';
import { Toggle } from '../ui/toggle';
import type { Configuration } from './configuration';

@Component({
  selector: 'nx-export-dialog',
  imports: [Dialog, EnvironmentTag, Icon, Toggle],
  template: `
    <nx-dialog label="Exportar" (closed)="closed.emit()">
      <h2>Exportar</h2>
      <p class="place">
        <nx-environment-tag [name]="environment()" />
        <span class="muted">{{ place() }}</span>
      </p>
      <ul class="list export-list">
        <li class="row">
          <span class="lines">Configuración</span>
          <strong>{{ plain() }}</strong>
        </li>
        @if (secrets()) {
          <li class="toggle-row"><nx-toggle [label]="'Secretos · ' + secrets()" [(checked)]="included" /></li>
        }
        @for (name of hidden(); track name) {
          <li class="row">
            <span class="lines mono variable-name">{{ name }}</span>
            <span class="concealed muted"><nx-icon name="lock" [size]="16" /> No se exporta</span>
          </li>
        }
      </ul>
      <div class="actions">
        <button class="button" type="button" (click)="closed.emit()">Cancelar</button>
        <button class="button primary grow" type="button" [disabled]="!plain() && !asksPasskey()" (click)="exported.emit(asksPasskey())">
          <nx-icon [name]="asksPasskey() ? 'passkey' : 'export'" [size]="18" />
          Exportar .env
        </button>
      </div>
    </nx-dialog>
  `,
})
export class ExportDialog {
  readonly environment = input.required<EnvironmentName>();
  readonly place = input.required<string>();
  readonly configuration = input.required<Configuration>();
  /** Whether the secrets go too. */
  readonly exported = output<boolean>();
  readonly closed = output<void>();
  protected readonly included = signal(true);
  private readonly variables = computed(() => this.configuration().variables);
  protected readonly plain = computed(
    () => this.variables().filter(({ kind }) => kind === 'value').length,
  );
  protected readonly secrets = computed(
    () => this.variables().filter(({ kind, hidden }) => kind === 'secret' && !hidden).length,
  );
  protected readonly hidden = computed(() =>
    this.variables()
      .filter(({ kind, hidden }) => kind === 'secret' && hidden)
      .map(({ name }) => name),
  );
  protected readonly asksPasskey = computed(() => this.secrets() > 0 && this.included());
}
