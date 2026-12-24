import { Component, input } from '@angular/core';
import { Icon } from './icon';
import type { IconName } from './icons';

export type Target = 'server' | 'mobile' | 'vercel' | 'render' | 'npm';

export const targetIcons: Record<Target, IconName> = {
  server: 'server',
  mobile: 'phone',
  vercel: 'globe',
  render: 'cloud',
  npm: 'package',
};

@Component({
  selector: 'nx-target-icon',
  imports: [Icon],
  template: `
    <span class="tile" [class.large]="!small()">
      <nx-icon [name]="icons[target()]" [size]="small() ? 19 : 21" />
    </span>
  `,
})
export class TargetIcon {
  readonly target = input.required<Target>();
  readonly small = input(false);
  protected readonly icons = targetIcons;
}
