import { Component, computed, inject, input } from '@angular/core';
import { Dot } from '../deploy/dot';
import { Icon } from '../ui/icon';
import { otherTime } from './ci';
import { CiWatch } from './ci-watch';

@Component({
  selector: 'nx-other-cis',
  imports: [Dot, Icon],
  template: `
    @if (runs().length) {
      <section class="other-cis" [class.card]="!framed()" [class.column]="framed()">
        <div class="other-cis-heading">
          <h2>Otras CI en marcha</h2>
          <span class="muted">{{ running() }}</span>
        </div>
        <ul [class.list]="framed()">
          @for (run of runs(); track run.id) {
            <li>
              <nx-dot [status]="run.dot" />
              <span class="lines">
                <strong class="label-main">{{ run.title }}</strong>
                <span class="label-sub muted mono">{{ run.branch }}</span>
                <span class="label-sub muted">{{ run.time }}</span>
              </span>
              @if (run.cut === 'cut') {
                <button
                  class="button"
                  type="button"
                  [attr.aria-label]="'Repetir la CI de ' + run.title"
                  [disabled]="watch.isRetrying(run.id)"
                  (click)="watch.retry(run)"
                >
                  @if (watch.isRetrying(run.id)) {
                    <nx-icon name="spinner" [size]="18" />
                  }
                  Repetir
                </button>
              } @else {
                <button
                  class="button"
                  type="button"
                  [attr.aria-label]="'Cortar la CI de ' + run.title"
                  [disabled]="run.cut === 'cutting'"
                  (click)="watch.cut(run)"
                >
                  @if (run.cut === 'cutting') {
                    <nx-icon name="spinner" [size]="18" />
                  }
                  Cortar
                </button>
              }
            </li>
          }
        </ul>
      </section>
    }
  `,
})
export class OtherCis {
  readonly framed = input(false);
  protected readonly watch = inject(CiWatch);
  protected readonly running = computed(
    () => this.runs().filter(({ cut }) => cut !== 'cut').length,
  );
  protected readonly runs = computed(() => {
    const { total } = this.watch.usual();
    return this.watch.others().map((run) => ({ ...run, ...this.lookOf(run, total) }));
  });

  private lookOf(run: ReturnType<CiWatch['others']>[number], usual: number | null) {
    if (run.cut === 'cut') return { dot: 'none' as const, time: 'Cortada' };
    const dot = run.status === 'queued' ? ('queued' as const) : ('running' as const);
    if (run.cut === 'cutting') return { dot, time: 'Cortando' };
    return { dot, time: otherTime(run, usual, this.watch.now()) };
  }
}
