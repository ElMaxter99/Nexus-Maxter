import { booleanAttribute, Component, computed, inject, input, output } from '@angular/core';
import { Connection } from '../core/connection';
import { Copies } from '../core/copies';
import { Reconnection } from '../core/reconnection';
import { Icon } from './icon';

@Component({
  selector: 'nx-load-error',
  imports: [Icon],
  template: `
    @if (connection.away()) {
      <div class="empty">
        <span class="emblem accent"><nx-icon name="offline" [size]="32" /></span>
        <div>
          <h2>{{ copy().title }}</h2>
          @if (copy().detail; as detail) {
            <p class="muted">{{ detail }}</p>
          }
        </div>
        <button
          class="button"
          type="button"
          [disabled]="reconnection.trying()"
          (click)="reconnection.retry()"
        >
          <nx-icon name="retry" [size]="18" />
          Reintentar
        </button>
      </div>
    } @else {
      <div class="empty" role="alert">
        <span class="emblem bad"><nx-icon name="warning" [size]="32" /></span>
        <h2>{{ text() }}</h2>
        <button class="button" type="button" (click)="retry.emit()">
          <nx-icon name="retry" [size]="18" />
          Reintentar
        </button>
      </div>
    }
  `,
})
export class LoadError {
  private readonly copies = inject(Copies);
  protected readonly connection = inject(Connection);
  protected readonly reconnection = inject(Reconnection);
  readonly text = input('No se ha podido cargar');
  /** Part of a page, not the whole of it. */
  readonly partial = input(false, { transform: booleanAttribute });
  readonly retry = output<void>();
  protected readonly copy = computed((): { title: string; detail?: string } => {
    if (this.partial()) return { title: 'Sin conexión' };
    return this.connection.away() && this.copies.expired()
      ? { title: 'La copia ha caducado', detail: 'Conéctate para ver tus proyectos' }
      : { title: 'Esta página no está guardada' };
  });
}
