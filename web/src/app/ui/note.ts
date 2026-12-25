import { Component, input } from '@angular/core';
import { Icon } from './icon';
import type { IconName } from './icons';

const noteIcons = {
  ok: 'check',
  bad: 'warning',
  run: 'spinner',
  wait: 'clock',
  plain: 'passkey',
} as const;

@Component({
  selector: 'nx-note',
  imports: [Icon],
  template: `
    <div class="note" [class]="kind()" [attr.role]="kind() === 'bad' ? 'alert' : 'status'">
      <nx-icon [name]="icon() ?? icons[kind()]" [weight]="2" />
      <span class="lines"><ng-content /></span>
      <ng-content select="[action]" />
    </div>
  `,
})
export class Note {
  readonly kind = input.required<keyof typeof noteIcons>();
  protected readonly icons = noteIcons;
  readonly icon = input<IconName>();
}
