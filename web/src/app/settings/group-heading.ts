import { Component, inject, input } from '@angular/core';
import { SettingsData } from './settings-data';

/** On a narrow screen the heading of the page already names the group. */
@Component({
  selector: 'nx-group-heading',
  template: `
    @if (!data.narrow()) {
      <header class="group-heading">
        <h2 tabindex="-1" autofocus>{{ label() }}</h2>
        <ng-content />
      </header>
    }
  `,
})
export class GroupHeading {
  readonly label = input.required<string>();
  protected readonly data = inject(SettingsData);
}
