import { Component } from '@angular/core';
import { Page } from '../shell/page';
import { TelegramAccountCard } from './telegram-account';
import { telegramPage } from './telegram-place';

@Component({
  imports: [Page, TelegramAccountCard],
  template: `
    <nx-page heading="Telegram" [back]="back" form="open">
      <nx-telegram-account />
    </nx-page>
  `,
})
export class TelegramPage {
  protected readonly back = telegramPage(false).back;
}
