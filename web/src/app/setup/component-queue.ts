import { Component, computed, inject, input } from '@angular/core';
import { Icon } from '../ui/icon';
import type { IconName } from '../ui/icons';
import { targetIcons } from '../ui/target-icon';
import { Draft } from './draft';
import { Round } from './round';

type State = 'added' | 'current' | 'failed' | 'pending';

const icons: Partial<Record<State, IconName>> = { added: 'check', failed: 'close' };
const descriptions = {
  added: 'Añadido',
  current: undefined,
  failed: 'Falla',
  pending: 'Pendiente',
};

@Component({
  selector: 'nx-component-queue',
  imports: [Icon],
  template: `
    @if (queue().length > 1) {
      <ol class="queue" aria-label="Componentes">
        @for (item of queue(); track item.target) {
          <li [class]="item.state" [attr.aria-current]="item.isCurrent ? 'step' : null">
            <nx-icon [name]="item.icon" [size]="14" [weight]="2.25" />
            {{ item.short }}
            @if (descriptions[item.state]; as description) {
              <span class="visually-hidden">{{ description }}</span>
            }
          </li>
        }
      </ol>
    }
  `,
})
export class ComponentQueue {
  private readonly draft = inject(Draft);
  private readonly round = inject(Round);
  readonly failing = input(false);
  protected readonly descriptions = descriptions;

  protected readonly queue = computed(() =>
    this.draft.types().map(({ target, short }) => {
      const isCurrent = target === this.draft.target();
      const state = this.stateOf(target, isCurrent);
      return { target, short, isCurrent, state, icon: icons[state] ?? targetIcons[target] };
    }),
  );

  private stateOf(target: keyof typeof targetIcons, isCurrent: boolean): State {
    if (this.round.isAdded(target)) return 'added';
    if (isCurrent) return this.failing() ? 'failed' : 'current';
    return this.round.outcomes()[target]?.state ?? 'pending';
  }
}
