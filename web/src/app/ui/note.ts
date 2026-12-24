import { Component, input } from '@angular/core';
import { Icon } from './icon';

@Component({
  selector: 'nx-note',
  imports: [Icon],
  template: `
    <div class="note" [class]="kind()" [attr.role]="kind() === 'bad' ? 'alert' : 'status'">
      <nx-icon [name]="icon() ?? (kind() === 'bad' ? 'warning' : 'clock')" [weight]="2" />
      <span class="note-text"><ng-content /></span>
      <ng-content select="[actions]" />
    </div>
  `,
})
export class Note {
  readonly kind = input.required<'bad' | 'wait'>();
  readonly icon = input<'warning' | 'clock'>();
}
