import { Component, input, linkedSignal } from '@angular/core';

const STORED = '/api/admin/telegram/photo?ngsw-bypass=true';
const LOGO = '/favicon.svg';

@Component({
  selector: 'nx-bot-photo',
  template: `<img [src]="source()" alt="Foto del bot" (error)="source.set(logo)" />`,
  host: { class: 'bot-photo', '[class.small]': 'small()' },
})
export class BotPhoto {
  /** A new one still to be saved, or null when it is going to be removed. */
  readonly chosen = input<string | null>();
  readonly small = input(false);
  protected readonly logo = LOGO;
  protected readonly source = linkedSignal(() => {
    const chosen = this.chosen();
    return chosen === null ? LOGO : (chosen ?? STORED);
  });
}
