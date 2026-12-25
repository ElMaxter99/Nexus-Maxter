import { Component, computed, input } from '@angular/core';
import { plural } from '../core/text';
import { Dot, type DotStatus } from '../deploy/dot';
import { Icon } from '../ui/icon';
import type { Merge } from './version';

@Component({
  selector: 'nx-merges',
  imports: [Dot, Icon],
  template: `
    <ul class="list checks merges">
      @for (row of rows(); track $index) {
        <li>
          <nx-dot [status]="row.dot" />
          <span class="lines mono">
            <span>{{ row.from }}</span>
            <nx-icon name="chevron" [size]="14" />
            <span class="visually-hidden">en</span>
            <strong>{{ row.into }}</strong>
          </span>
          <span class="detail" [class.clash]="row.dot === 'failed'">{{ row.detail }}</span>
        </li>
      }
    </ul>
  `,
})
export class Merges {
  readonly merges = input.required<Merge[]>();
  readonly rehearsing = input(false);
  protected readonly rows = computed(() => {
    const next = this.rehearsing()
      ? this.merges().findIndex(({ status }) => status === 'waiting')
      : -1;
    return this.merges().map((merge, index) => ({ ...merge, ...describe(merge, index === next) }));
  });
}

function describe({ status, changes }: Merge, isNext: boolean): { dot: DotStatus; detail: string } {
  switch (status) {
    case 'merged':
      return { dot: 'succeeded', detail: plural(changes, 'cambio', 'cambios') };
    case 'current':
      return { dot: 'succeeded', detail: 'Al día' };
    case 'conflict':
      return { dot: 'failed', detail: 'Conflicto' };
    default:
      return isNext ? { dot: 'running', detail: 'Probando' } : { dot: 'waiting', detail: '' };
  }
}
