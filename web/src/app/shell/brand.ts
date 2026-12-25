import { Component } from '@angular/core';
import { version } from '../core/version';
import { Icon } from '../ui/icon';

@Component({
  selector: 'nx-brand',
  imports: [Icon],
  template: `
    <span class="logo"><nx-icon name="logo" [size]="19" [weight]="2.5" /></span>
    <span class="brand-lines">
      <span class="brand-name">Nexus</span>
      <span class="version">{{ version }}</span>
    </span>
  `,
})
export class Brand {
  protected readonly version = version;
}
