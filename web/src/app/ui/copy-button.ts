import { Component, inject, input, signal } from '@angular/core';
import { Toasts } from '../core/toasts';
import { Icon } from './icon';

@Component({
  selector: 'nx-copy-button',
  imports: [Icon],
  template: `
    @if (compact()) {
      <button class="icon-button" type="button" [attr.aria-label]="copied() ? 'Copiado' : label()" (click)="copy()">
        <nx-icon [name]="copied() ? 'check' : 'copy'" [size]="22" />
      </button>
    } @else {
      <button class="button wide" [class.primary]="primary()" type="button" (click)="copy()">
        <nx-icon [name]="copied() ? 'check' : 'copy'" [size]="18" />
        {{ copied() ? 'Copiado' : label() }}
      </button>
    }
  `,
})
export class CopyButton {
  private readonly toasts = inject(Toasts);
  readonly text = input.required<string>();
  readonly label = input('Copiar');
  readonly primary = input(false);
  readonly compact = input(false);
  protected readonly copied = signal(false);

  protected async copy() {
    try {
      await navigator.clipboard.writeText(this.text());
      this.copied.set(true);
    } catch {
      this.toasts.show('No se ha podido copiar', 'bad');
    }
  }
}
