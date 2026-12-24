import { Component, input } from '@angular/core';
import { Icon } from '../ui/icon';

export type Check = { label: string; state: 'todo' | 'run' | 'ok' | 'bad' };

const icons = { ok: 'check', run: 'spinner', bad: 'close' } as const;
const descriptions = { todo: 'Pendiente', run: 'En curso', ok: 'Correcto', bad: 'Falla' };

@Component({
  selector: 'nx-check-list',
  imports: [Icon],
  template: `
    <ul class="card checks">
      @for (check of checks(); track check.label) {
        <li>
          <span class="dot" [class]="check.state">
            @if (check.state !== 'todo') {
              <nx-icon [name]="icons[check.state]" [size]="15" [weight]="2.5" />
            }
          </span>
          {{ check.label }}
          <span class="visually-hidden">{{ descriptions[check.state] }}</span>
        </li>
      }
    </ul>
  `,
})
export class CheckList {
  readonly checks = input.required<Check[]>();
  protected readonly icons = icons;
  protected readonly descriptions = descriptions;
}
