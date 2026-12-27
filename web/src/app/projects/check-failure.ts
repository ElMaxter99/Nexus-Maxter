import { Component, computed, input, output } from '@angular/core';
import { Icon } from '../ui/icon';
import { NeedsConnection } from '../ui/needs-connection';
import { Note } from '../ui/note';
import { causeText, type FailedCheck } from './failed-checks';

@Component({
  selector: 'nx-check-failure',
  imports: [NeedsConnection, Icon, Note],
  template: `
    <nx-note kind="bad" icon="warning">
      @if (blockedRepository(); as name) {
        <span class="label-main">{{ text() }}</span>
        <span class="label-sub mono">{{ name }}</span>
      } @else {
        {{ text() }}
      }
      <button nxNeedsConnection action class="button" type="button" [disabled]="busy()" (click)="retry.emit()">
        @if (busy()) {
          <nx-icon name="spinner" [size]="18" />
        }
        Reintentar
      </button>
    </nx-note>
  `,
})
export class CheckFailure {
  readonly check = input.required<FailedCheck>();
  readonly repository = input<string | null>(null);
  readonly since = input('');
  readonly busy = input(false);
  readonly retry = output<void>();
  protected readonly blockedRepository = computed(() => {
    const { provider, reason } = this.check();
    const blocked = provider === 'github' && ['permissions', 'missing'].includes(reason);
    return blocked ? this.repository() : null;
  });
  protected readonly text = computed(() => {
    const cause = causeText(this.check());
    return cause.endsWith('no responde') ? `${cause} ${this.since()}`.trim() : cause;
  });
}
