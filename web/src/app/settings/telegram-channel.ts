import { Component, inject } from '@angular/core';
import { TelegramAccountCard } from '../telegram/telegram-account';
import { GroupHeading } from './group-heading';
import { SettingsData } from './settings-data';

@Component({
  imports: [GroupHeading, TelegramAccountCard],
  template: `
    <nx-group-heading label="Telegram" back="/settings/alerts" />
    <nx-telegram-account (changed)="data.links.load()" />
  `,
})
export class TelegramChannel {
  protected readonly data = inject(SettingsData);
}
