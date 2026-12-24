import { Component, input } from '@angular/core';
import { Icon } from './icon';

@Component({
  selector: 'button[nxSubmit]',
  imports: [Icon],
  host: {
    type: 'submit',
    class: 'button primary',
    '[disabled]': 'busy() || disabled()',
    '[attr.aria-busy]': 'busy() || null',
  },
  template: `
    @if (busy()) {
      <nx-icon name="spinner" [size]="18" />
      {{ busyLabel() }}
    } @else {
      <ng-content />
    }
  `,
})
export class SubmitButton {
  readonly busy = input(false);
  readonly busyLabel = input('Comprobando');
  readonly disabled = input(false);
}
