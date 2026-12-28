import { Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '../ui/icon';
import { SettingsData } from './settings-data';

/** On a narrow screen the heading of the page already names the group. */
@Component({
  selector: 'nx-group-heading',
  imports: [Icon, RouterLink],
  template: `
    @if (!data.narrow()) {
      <header class="group-heading">
        @if (back(); as path) {
          <a class="icon-button back" [routerLink]="path" aria-label="Volver a Avisos">
            <nx-icon name="back" [size]="22" />
          </a>
        }
        <h2 tabindex="-1" autofocus>{{ label() }}</h2>
        <ng-content />
      </header>
    }
  `,
})
export class GroupHeading {
  readonly label = input.required<string>();
  readonly back = input<string>();
  protected readonly data = inject(SettingsData);
}
