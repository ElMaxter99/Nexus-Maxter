import { Component, inject, input } from '@angular/core';
import { Router } from '@angular/router';
import { Icon } from '../ui/icon';
import type { IconName } from '../ui/icons';

@Component({
  selector: 'nx-no-results',
  imports: [Icon],
  template: `
    <div class="empty" role="status">
      <span class="emblem accent"><nx-icon [name]="icon()" [size]="32" /></span>
      <h2>Sin resultados</h2>
      <button class="button" type="button" (click)="clear()">Quitar filtros</button>
    </div>
  `,
})
export class NoResults {
  private readonly router = inject(Router);
  readonly icon = input<IconName>('search');

  protected clear() {
    void this.router.navigate([], { queryParams: {}, replaceUrl: true });
  }
}
