import { Component, input } from '@angular/core';
import { Icon } from './icon';

@Component({
  selector: 'nx-note',
  imports: [Icon],
  template: `
    <div class="note" [class]="kind()" [attr.role]="kind() === 'bad' ? 'alert' : 'status'">
      <nx-icon [name]="icon() ?? icons[kind()]" [weight]="2" />
      <span><ng-content /></span>
      <ng-content select="[action]" />
    </div>
  `,
})
export class Note {
  readonly kind = input.required<'ok' | 'bad' | 'wait'>();
  readonly icon = input<'warning' | 'clock'>();
  protected readonly icons = { ok: 'check', bad: 'warning', wait: 'clock' } as const;
}
