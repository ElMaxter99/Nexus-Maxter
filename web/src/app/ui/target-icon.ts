import { Component, input } from '@angular/core';
import { Icon } from './icon';
import type { IconName } from './icons';

export type Target = 'server' | 'mobile' | 'vercel' | 'render' | 'npm';

const targetIcons: Record<Target, IconName> = {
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
    <span class="tile large"><nx-icon [name]="icons[target()]" [size]="21" /></span>
  `,
})
export class TargetIcon {
  readonly target = input.required<Target>();
  protected readonly icons = targetIcons;
}
