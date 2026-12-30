import { Component, input } from '@angular/core';
import { Icon } from '../ui/icon';

@Component({
  selector: 'li[nxConnectStep]',
  imports: [Icon],
  host: {
    '[attr.aria-current]': "state() === 'current' ? 'step' : null",
    '[class]': 'state()',
  },
  template: `
    <div class="connect-step">
      <span class="step-mark" aria-hidden="true">
        @switch (state()) {
          @case ('done') {
            <nx-icon name="check" [size]="16" [weight]="2.25" />
          }
          @case ('failed') {
            <nx-icon name="warning" [size]="16" [weight]="2.25" />
          }
          @case ('busy') {
            <nx-icon name="spinner" [size]="16" [weight]="2.25" />
          }
          @default {
            {{ number() }}
          }
        }
      </span>
      <strong class="lines">{{ heading() }}</strong>
      @if (detail(); as text) {
        <span class="muted digits">{{ text }}</span>
      }
    </div>
    <ng-content />
  `,
})
export class ConnectStep {
  readonly number = input.required<number>();
  readonly heading = input.required<string>();
  readonly detail = input<string | undefined>();
  readonly state = input.required<'done' | 'current' | 'busy' | 'failed' | 'todo'>();
}
