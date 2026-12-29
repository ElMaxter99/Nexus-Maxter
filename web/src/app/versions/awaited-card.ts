import { Component, input, output } from '@angular/core';
import { Dot } from '../deploy/dot';
import { Icon } from '../ui/icon';
import { NeedsConnection } from '../ui/needs-connection';

/** A version that is waiting for its CI, with the way to call it off. */
@Component({
  selector: 'nx-awaited-card',
  imports: [Dot, Icon, NeedsConnection],
  template: `
    <section class="card awaited-card" aria-label="Programada">
      <div class="identity-row">
        <nx-dot status="approval" />
        <span class="lines" role="status">
          <strong class="label-main">{{ text() }}</strong>
          <span class="label-sub">{{ detail() }}</span>
        </span>
      </div>
      <button
        nxNeedsConnection
        class="button"
        type="button"
        [disabled]="busy()"
        (click)="cancelled.emit()"
      >
        @if (busy()) {
          <nx-icon name="spinner" [size]="18" />
        }
        {{ action() }}
      </button>
    </section>
  `,
})
export class AwaitedCard {
  readonly text = input.required<string>();
  readonly detail = input.required<string>();
  readonly action = input.required<string>();
  readonly busy = input(false);
  readonly cancelled = output<void>();
}
