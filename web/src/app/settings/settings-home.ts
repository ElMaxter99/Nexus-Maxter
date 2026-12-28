import { Component, inject } from '@angular/core';
import { AccountGroup } from './account-group';
import { SettingsData } from './settings-data';
import { SettingsMenu } from './settings-menu';

@Component({
  imports: [AccountGroup, SettingsMenu],
  template: `
    @if (data.narrow()) {
      <nx-settings-menu />
    } @else {
      <nx-account-group />
    }
  `,
})
export class SettingsHome {
  protected readonly data = inject(SettingsData);
}
