import { Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { version } from '../core/version';
import { NewVersion } from '../nexus/new-version';
import { Icon } from '../ui/icon';

@Component({
  selector: 'nx-brand',
  imports: [Icon, RouterLink],
  template: `
    <span class="logo"><nx-icon name="logo" [size]="19" [weight]="2.5" /></span>
    <span class="brand-lines">
      <span class="brand-name">Nexus</span>
      @if (linked()) {
        <a
          class="version version-link"
          routerLink="/account/version"
          [attr.aria-label]="'Versión de Nexus: ' + version + (newVersion.found() ? ' Nueva' : '')"
        >
          {{ version }}
          @if (newVersion.found()) {
            <span class="new-mark">Nueva</span>
          }
        </a>
      } @else {
        <span class="version">{{ version }}</span>
      }
    </span>
  `,
})
export class Brand {
  readonly linked = input(false);
  protected readonly newVersion = inject(NewVersion);
  protected readonly version = version;
}
