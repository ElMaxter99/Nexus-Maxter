import { Component, computed, input } from '@angular/core';
import { Icon } from './icon';

export const badgeIcons = {
  ok: 'check',
  run: 'spinner',
  wait: 'clock',
  bad: 'close',
  off: 'pause',
} as const;

@Component({
  selector: 'nx-badge',
  imports: [Icon],
  template: `
    <span class="badge" [class]="kind()">
      <nx-icon [name]="icon()" [size]="14" [weight]="2.25" />
      <ng-content />
    </span>
  `,
})
export class Badge {
  readonly kind = input.required<keyof typeof badgeIcons>();
  protected readonly icon = computed(() => badgeIcons[this.kind()]);
}
