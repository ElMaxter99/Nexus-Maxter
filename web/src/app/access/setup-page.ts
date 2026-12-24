import { Component, computed, inject, input } from '@angular/core';
import { SessionStore } from '../core/session';

/** The third step, connecting GitHub, only belongs to people who deploy. */
@Component({
  selector: 'nx-setup-page',
  template: `
    <div class="setup-form">
      <h1 tabindex="-1">{{ heading() }}</h1>
      <div class="steps">
        @for (number of steps(); track number) {
          <i [class.done]="number <= step()"></i>
        }
        {{ step() }} de {{ steps().length }}
      </div>
      <div class="setup-body"><ng-content /></div>
      <div class="foot"><ng-content select="[foot]" /></div>
    </div>
  `,
})
export class SetupPage {
  private readonly session = inject(SessionStore);
  readonly heading = input.required<string>();
  readonly step = input.required<1 | 2 | 3>();
  protected readonly steps = computed(() =>
    this.session.current()?.user.role === 'superadmin' ? [1, 2] : [1, 2, 3],
  );
}
