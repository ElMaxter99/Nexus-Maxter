import { Component, input, output } from '@angular/core';
import { Icon } from '../ui/icon';

@Component({
  selector: 'nx-more-entries',
  imports: [Icon],
  template: `
    @if (shown() < total()) {
      <div class="more-entries">
        <span class="muted" role="status">{{ shown() }} de {{ total() }}</span>
        <button
          class="button"
          type="button"
          [disabled]="loading()"
          [attr.aria-busy]="loading() || null"
          (click)="more.emit()"
        >
          @if (loading()) {
            <nx-icon name="spinner" [size]="18" />
          }
          Ver más
        </button>
      </div>
    }
  `,
})
export class MoreEntries {
  readonly shown = input.required<number>();
  readonly total = input.required<number>();
  readonly loading = input(false);
  readonly more = output<void>();
}
