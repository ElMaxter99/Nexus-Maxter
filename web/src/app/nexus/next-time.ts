import { Component, computed, input } from '@angular/core';
import { clockTime, fullDay, localDay } from '../schedules/schedule';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import type { IconName } from '../ui/icons';
import { breakNames } from './rules';
import type { Moments } from './schedule';

/** The moments of the first time, once the rules have moved them. */
@Component({
  selector: 'nx-next-time',
  imports: [Badge, Icon],
  template: `
    <ul class="list next-time" aria-live="polite">
      @for (row of rows(); track row.label) {
        <li>
          <span class="tile"><nx-icon [name]="row.icon" [size]="19" /></span>
          <span class="lines">
            <span class="label-sub">{{ row.label }}</span>
            @if (!moments()) {
              <span class="skeleton text short"></span>
            } @else {
              <span class="label-main">{{ row.moment }}</span>
            }
          </span>
          @if (row.movedBy; as movedBy) {
            <nx-badge kind="wait">{{ breakNames[movedBy] }}</nx-badge>
          }
        </li>
      }
    </ul>
  `,
})
export class NextTime {
  readonly moments = input.required<Moments | undefined>();
  readonly creates = input.required<boolean>();
  readonly deploys = input.required<boolean>();

  protected readonly breakNames = breakNames;
  protected readonly rows = computed(() => {
    const { createAt, deployAt, movedBy } = this.moments() ?? {};
    const row = (label: string, icon: IconName, moment?: string | null) => ({
      label,
      icon,
      moment: moment ? momentName(moment) : 'Sin fecha',
      movedBy: undefined as typeof movedBy,
    });
    return [
      ...(this.creates() ? [row('Crear', 'tag', createAt)] : []),
      ...(this.deploys() ? [{ ...row('Desplegar', 'rocket', deployAt), movedBy }] : []),
    ];
  });
}

const momentName = (moment: string) =>
  `${fullDay(localDay(new Date(moment)))}, ${clockTime(moment)}`;
