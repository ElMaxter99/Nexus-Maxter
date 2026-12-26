import { Component, computed, input, linkedSignal } from '@angular/core';
import { Icon } from '../ui/icon';

const STORED = '/api/admin/telegram/photo?ngsw-bypass=true';

@Component({
  selector: 'nx-bot-photo',
  imports: [Icon],
  template: `
    @if (shown()) {
      <img [src]="source()" alt="Foto del bot" (error)="shown.set(false)" />
    } @else {
      <span role="img" aria-label="Foto del bot"><nx-icon name="logo" [size]="32" [weight]="2.5" /></span>
    }
  `,
  host: { class: 'bot-photo', '[class.small]': 'small()' },
})
export class BotPhoto {
  /** A new one still to be saved, or null when it is going to be removed. */
  readonly chosen = input<string | null>();
  readonly small = input(false);
  protected readonly source = computed(() => this.chosen() ?? STORED);
  protected readonly shown = linkedSignal(() => this.chosen() !== null);
}
