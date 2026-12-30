import { Component, computed, input } from '@angular/core';
import { Icon } from '../ui/icon';
import type { IconName } from '../ui/icons';
import type { CheckStatus, StageStatus } from './deployment';

type Look = { kind: 'ok' | 'bad' | 'run' | 'wait' | 'off' | 'todo'; icon?: IconName };

const looks: Record<
  CheckStatus | StageStatus | 'approval' | 'stopped' | 'queued' | 'late' | 'cut' | 'warned',
  Look
> = {
  passed: { kind: 'ok', icon: 'check' },
  succeeded: { kind: 'ok', icon: 'check' },
  failed: { kind: 'bad', icon: 'close' },
  running: { kind: 'run', icon: 'spinner' },
  approval: { kind: 'wait', icon: 'clock' },
  none: { kind: 'off', icon: 'minus' },
  unknown: { kind: 'off', icon: 'minus' },
  skipped: { kind: 'off', icon: 'minus' },
  queued: { kind: 'off', icon: 'clock' },
  late: { kind: 'wait', icon: 'spinner' },
  stopped: { kind: 'off', icon: 'close' },
  cut: { kind: 'off', icon: 'stop' },
  warned: { kind: 'wait', icon: 'warning' },
  waiting: { kind: 'todo' },
};

export type DotStatus = keyof typeof looks;

@Component({
  selector: 'nx-dot',
  imports: [Icon],
  template: `
    <span class="dot" [class]="look().kind">
      @if (look().icon; as icon) {
        <nx-icon [name]="icon" [size]="14" [weight]="2.25" />
      }
    </span>
  `,
})
export class Dot {
  readonly status = input.required<DotStatus>();
  protected readonly look = computed(() => looks[this.status()]);
}
