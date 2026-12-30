import { Component, computed, input, linkedSignal } from '@angular/core';

const STORED = '/api/admin/telegram/photo?ngsw-bypass=true';

/** Without a photo it shows the initial, as Telegram does. */
@Component({
  selector: 'nx-bot-photo',
  template: `
    @if (source(); as photo) {
      <img [src]="photo" alt="Foto del bot" (error)="source.set(null)" />
    } @else {
      <span class="bot-initial" role="img" aria-label="Sin foto">{{ initial() }}</span>
    }
  `,
  host: { class: 'bot-photo', '[class.small]': 'small()' },
})
export class BotPhoto {
  readonly name = input.required<string>();
  /** Whether Telegram has one. */
  readonly stored = input.required<boolean | null>();
  /** A new one still to be saved, or null when it is going to be removed. */
  readonly chosen = input<string | null>();
  readonly small = input(false);
  protected readonly initial = computed(() => [...this.name().trim()][0]?.toUpperCase() ?? '');
  protected readonly source = linkedSignal(() => {
    const chosen = this.chosen();
    if (chosen !== undefined) return chosen;
    return this.stored() === false ? null : STORED;
  });
}
