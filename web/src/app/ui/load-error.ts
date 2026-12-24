import { Component, input, output } from '@angular/core';
import { Icon } from './icon';

@Component({
  selector: 'nx-load-error',
  imports: [Icon],
  template: `
    <div class="empty" role="alert">
      <span class="emblem bad"><nx-icon name="warning" [size]="32" /></span>
      <h2>{{ text() }}</h2>
      <button class="button" type="button" (click)="retry.emit()">
        <nx-icon name="retry" [size]="18" />
        Reintentar
      </button>
    </div>
  `,
})
export class LoadError {
  readonly text = input('No se ha podido cargar');
  readonly retry = output<void>();
}
