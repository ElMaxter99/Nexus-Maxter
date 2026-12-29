import { Component, computed, inject, input, linkedSignal } from '@angular/core';
import { Dot, type DotStatus } from '../deploy/dot';
import { Icon } from '../ui/icon';
import { countUnfinished, stateDots, stateTexts, tallyOf } from './ci';
import { CiTime } from './ci-time';
import { CiWatch } from './ci-watch';

type Summary = { dot: DotStatus; text: string };

/** What a version has to pass, told in a line until somebody wants to see all of it. */
@Component({
  selector: 'nx-checks-card',
  imports: [CiTime, Dot, Icon],
  template: `
    <section class="card checks-card" aria-label="Comprobaciones">
      @if (loading()) {
        <div class="checks-summary" role="status" aria-label="Cargando las comprobaciones">
          <span class="skeleton dot"></span>
          <span class="lines">
            <h2>Comprobaciones</h2>
            <span class="skeleton text short"></span>
          </span>
        </div>
        <span class="skeleton ci-bar"></span>
      } @else {
        <details #details [open]="open()" (toggle)="open.set(details.open)">
          <summary class="checks-summary">
            <nx-dot [status]="summary().dot" />
            <span class="lines">
              <h2>Comprobaciones</h2>
              <span class="label-sub" role="status" [class.danger-text]="failed()">
                {{ summary().text }}
              </span>
            </span>
            <nx-icon class="muted checks-toggle" name="chevron" [size]="18" />
          </summary>
          @if (open()) {
            <div class="checks-body"><ng-content /></div>
          }
        </details>
        @if (!open() && ci() === 'running' && watch.view(); as run) {
          <div class="ci" [class.late]="run.progress.state === 'late'">
            <nx-ci-time [progress]="run.progress" />
          </div>
        }
      }
    </section>
  `,
})
export class ChecksCard {
  readonly ci = input.required<'passed' | 'failed' | 'running' | 'none' | undefined>();
  /** How many of the others have not passed. */
  readonly unmet = input(0);
  readonly waiting = input(false);
  protected readonly watch = inject(CiWatch);

  protected readonly loading = computed(
    () =>
      this.waiting() || (this.ci() === 'running' && !this.watch.loaded() && !this.watch.failed()),
  );
  protected readonly failed = computed(() => this.ci() === 'failed' || this.unmet() > 0);
  /** It opens by itself when something fails, but never closes what somebody is looking at. */
  protected readonly open = linkedSignal<boolean, boolean>({
    source: this.failed,
    computation: (failed, previous) => failed || !!previous?.value,
  });
  protected readonly summary = computed<Summary>(() => {
    const unmet = this.unmet();
    const run = this.watch.view();
    if (unmet > 0) {
      const all = unmet + (this.ci() === 'failed' ? 1 : 0);
      return {
        dot: 'failed',
        text: `${all} ${all === 1 ? 'comprobación' : 'comprobaciones'} sin pasar`,
      };
    }
    switch (this.ci()) {
      case 'failed': {
        const count = run ? countUnfinished(run) : 0;
        const jobs = `${count} ${count === 1 ? 'trabajo' : 'trabajos'} sin pasar`;
        const state = run?.status === 'cancelled' ? 'cancelled' : 'failed';
        return { dot: 'failed', text: count > 0 ? jobs : stateTexts[state] };
      }
      case 'running': {
        const state = run?.progress.state ?? 'running';
        const text = [stateTexts[state], run && tallyOf(run)].filter(Boolean).join(' · ');
        return { dot: stateDots[state], text };
      }
      default:
        return { dot: 'passed', text: 'Todo en verde' };
    }
  });
}
