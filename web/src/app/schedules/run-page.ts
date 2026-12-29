import { Component, computed, effect, inject, input } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { Api } from '../core/api';
import { Page } from '../shell/page';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import type { RunDetails } from './run';
import { type RunLink, RunLinks } from './run-links';
import { summary } from './schedule';
import { ScheduleRun } from './schedule-run';

const REFRESH_WHILE_STILL = 30_000;
const REFRESH_WHILE_RUNNING = 5_000;

@Component({
  imports: [LoadError, Page, RunLinks, ScheduleRun],
  template: `
    <nx-page heading="Ejecución" [back]="back()">
      @if (details.value(); as found) {
        <div class="columns">
          <nx-schedule-run
            [run]="found.run"
            [schedule]="found.schedule"
            [current]="found.current"
            (changed)="details.load()"
            (stale)="details.load()"
          />
          <nx-run-links [links]="links()" />
        </div>
      } @else if (details.failure()) {
        <nx-load-error (retry)="details.load()" />
      } @else {
        <div class="columns" role="status" aria-label="Cargando">
          <span class="skeleton block"></span>
          <span class="skeleton half-block"></span>
        </div>
      }
    </nx-page>
  `,
})
export class RunPage {
  private readonly api = inject(Api);
  readonly id = input.required<string>();
  private readonly filters = inject(ActivatedRoute).snapshot.queryParams;
  protected readonly details = createLoader(() =>
    this.api.get<RunDetails>(`/schedules/runs/${encodeURIComponent(this.id())}`),
  );
  protected readonly back = computed(() => {
    const projectId = this.details.value()?.schedule.projectId;
    return projectId
      ? { path: `/projects/${projectId}/history`, label: 'Historial', query: this.filters }
      : { path: '/schedules', label: 'Programados' };
  });
  protected readonly links = computed((): RunLink[] => {
    const { run, schedule } = this.details.value() ?? {};
    if (!run || !schedule) return [];
    const { id, componentId, component, deleted } = schedule;
    const links: RunLink[] = [
      { label: 'Componente', value: component, path: ['/components', componentId] },
      {
        label: 'Programado',
        value: deleted ? 'Borrado' : summary(schedule),
        path: deleted ? null : ['/schedules', id],
      },
    ];
    if (run.deployment) {
      links.push({
        label: 'Despliegue',
        value: `${run.tag ?? 'Versión'} en ${run.environment.toUpperCase()}`,
        path: ['/operations', run.deployment.id],
      });
    }
    return links;
  });

  constructor() {
    effect((onCleanup) => {
      const { run } = this.details.value() ?? {};
      if (!run?.unfinished) return;
      const isStill = ['waiting', 'looking', 'approval', 'pending'].includes(run.state);
      const timer = setInterval(
        () => void this.details.load(),
        isStill ? REFRESH_WHILE_STILL : REFRESH_WHILE_RUNNING,
      );
      onCleanup(() => clearInterval(timer));
    });
  }
}
