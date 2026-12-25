import { Component, computed, input, output } from '@angular/core';
import { Icon } from '../ui/icon';
import { NeedsConnection } from '../ui/needs-connection';
import { Note } from '../ui/note';
import type { Target } from '../ui/target-icon';
import { providerNames } from './project-details';

@Component({
  selector: 'nx-check-failures',
  imports: [NeedsConnection, Icon, Note],
  template: `
    @if (names().length) {
      <nx-note [kind]="kind()" icon="warning">
        {{ names().join(' y ') }} {{ names().length > 1 ? 'no responden' : 'no responde' }}
        {{ since() }}
        <button nxNeedsConnection action class="button" type="button" [disabled]="busy()" (click)="retry.emit()">
          @if (busy()) {
            <nx-icon name="spinner" [size]="18" />
          }
          Reintentar
        </button>
      </nx-note>
    }
  `,
})
export class CheckFailures {
  readonly targets = input.required<Target[]>();
  readonly kind = input<'bad' | 'wait'>('bad');
  readonly since = input('');
  readonly busy = input(false);
  readonly retry = output<void>();
  protected readonly names = computed(() => [
    ...new Set(this.targets().map((target) => providerNames[target])),
  ]);
}
