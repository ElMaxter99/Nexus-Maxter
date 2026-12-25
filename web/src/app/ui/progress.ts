import { Component, computed, input } from '@angular/core';

@Component({
  selector: 'nx-progress',
  template: `
    <div class="stack tight" [class.reversed]="status()">
      <div
        class="progress"
        role="progressbar"
        aria-valuemin="0"
        [attr.aria-label]="label()"
        [attr.aria-valuemax]="total()"
        [attr.aria-valuenow]="done()"
      >
        <span [style.width.%]="percentage()"></span>
      </div>
      @if (status(); as text) {
        <div class="progress-status">
          <span role="status">{{ text }}</span>
          <span class="mono">{{ done() }} de {{ total() }}</span>
        </div>
      } @else {
        <span class="mono muted">{{ done() }} de {{ total() }}</span>
      }
    </div>
  `,
})
export class Progress {
  readonly label = input.required<string>();
  readonly status = input<string>();
  readonly done = input.required<number>();
  readonly total = input.required<number>();
  protected readonly percentage = computed(() => (this.done() / this.total()) * 100);
}
