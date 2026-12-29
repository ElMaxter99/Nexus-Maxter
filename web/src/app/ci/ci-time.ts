import { Component, input } from '@angular/core';
import type { progressOf } from './ci';

@Component({
  selector: 'nx-ci-time',
  host: { class: 'ci-time' },
  template: `
    @let shown = progress();
    @if (shown.percent !== null) {
      <div
        class="progress accent"
        role="progressbar"
        aria-label="Progreso de la CI"
        aria-valuemin="0"
        aria-valuemax="100"
        [attr.aria-valuenow]="shown.percent"
      >
        <span [style.width.%]="shown.percent"></span>
      </div>
    }
    <div class="progress-status">
      <span>{{ shown.elapsed }}</span>
      <span class="muted ci-left">{{ shown.left }}</span>
    </div>
  `,
})
export class CiTime {
  readonly progress = input.required<ReturnType<typeof progressOf>>();
}
