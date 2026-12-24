import { Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import type { OperationSummary } from '../deploy/deployment';
import { Dot } from '../deploy/dot';
import { poll } from '../deploy/poll';
import { environmentLabel, longDuration, versionName } from '../deploy/wording';
import { Icon } from '../ui/icon';
import type { Target } from '../ui/target-icon';

const FOLLOW_EVERY = 3_000;

@Component({
  selector: 'nx-running-operation',
  imports: [Dot, Icon, RouterLink],
  template: `
    <a class="card running-card" [routerLink]="['/operations', current().id]">
      <span class="identity-row">
        <nx-dot [status]="current().status === 'waiting' ? 'approval' : 'running'" />
        <span class="lines">
          <span class="label-main mono">{{ name() }}</span>
          <span class="label-sub">{{ detail() }}</span>
        </span>
        <nx-icon class="muted" name="chevron" [size]="20" />
      </span>
      @if (current().stages.length) {
        <span class="stage-bar">
          @for (stage of current().stages; track stage.id) {
            <i [class]="stage.status"></i>
          }
          <span class="muted">{{ step() }} de {{ current().stages.length }}</span>
        </span>
      }
    </a>
  `,
})
export class RunningOperation {
  private readonly api = inject(Api);
  readonly operation = input.required<OperationSummary>();
  readonly target = input.required<Target>();
  readonly finished = output<void>();
  private readonly latest = signal<OperationSummary | undefined>(undefined);
  private readonly now = signal(Date.now());
  protected readonly current = computed(() => {
    const latest = this.latest();
    return latest?.id === this.operation().id ? latest : this.operation();
  });
  protected readonly name = computed(() => versionName(this.current(), this.target()));
  protected readonly step = computed(() => {
    const { stages } = this.current();
    const done = stages.filter(({ status }) => status === 'succeeded' || status === 'skipped');
    return Math.min(stages.length, done.length + 1);
  });
  protected readonly detail = computed(() => {
    const { environment, kind, status, createdAt } = this.current();
    const where = environmentLabel(environment);
    if (status === 'waiting') return `Por aprobar en ${where}`;
    const action = kind === 'rollback' ? 'Volver a esta versión' : 'Desplegar';
    return `${action} en ${where} · ${longDuration(createdAt, null, this.now())}`;
  });
  private readonly watch = poll(
    () => this.follow(),
    () => FOLLOW_EVERY,
  );

  constructor() {
    effect(() => {
      this.operation();
      this.watch();
    });
  }

  private async follow() {
    try {
      const operation = await this.api.get<OperationSummary>(`/operations/${this.operation().id}`);
      this.latest.set(operation);
      this.now.set(Date.now());
      if (!isOpen(operation)) this.finished.emit();
    } catch {
      this.now.set(Date.now());
    }
  }
}

export const isOpen = ({ status }: Pick<OperationSummary, 'status'>) =>
  status === 'running' || status === 'waiting';
