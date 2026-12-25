import { Component, computed, input } from '@angular/core';
import { Icon } from './icon';
import type { IconName } from './icons';

export const badgeIcons = {
  ok: 'check',
  run: 'spinner',
  wait: 'clock',
  bad: 'close',
  off: 'pause',
  new: 'rocket',
} as const;

@Component({
  selector: 'nx-badge',
  imports: [Icon],
  template: `
    <span class="badge" [class]="kind()">
      <nx-icon [name]="shown()" [size]="14" [weight]="2.25" />
      <ng-content />
    </span>
  `,
})
export class Badge {
  readonly kind = input.required<keyof typeof badgeIcons>();
  readonly icon = input<IconName>();
  protected readonly shown = computed(() => this.icon() ?? badgeIcons[this.kind()]);
}
