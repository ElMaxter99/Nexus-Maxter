import { Component, computed, effect, inject, input, type Signal, signal } from '@angular/core';
import { Api } from '../core/api';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import type { IconName } from '../ui/icons';
import { blockerNames, clockTime, fullDay, localDay, type RuleBreak } from './schedule';

type Moments = {
  createAt: string | null;
  deployAt: string | null;
  movedFrom: string | null;
  movedBy: RuleBreak | null;
};

const PAUSE_TYPING = 250;
const noMoments: Moments = { createAt: null, deployAt: null, movedFrom: null, movedBy: null };

/** Asks for the moments of what is being filled in, once it can be scheduled. */
export function createPreview(path: string, request: () => unknown): Signal<Moments | undefined> {
  const api = inject(Api);
  const moments = signal<Moments | undefined>(undefined);
  effect((onCleanup) => {
    const asked = request();
    if (!asked) return;
    let current = true;
    const timer = setTimeout(async () => {
      const found = await api.post<Moments>(path, asked).catch(() => noMoments);
      if (current) moments.set(found);
    }, PAUSE_TYPING);
    onCleanup(() => {
      current = false;
      clearTimeout(timer);
    });
  });
  return moments;
}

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
            <nx-badge kind="wait">{{ blockerNames[movedBy] }}</nx-badge>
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

  protected readonly blockerNames = blockerNames;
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
