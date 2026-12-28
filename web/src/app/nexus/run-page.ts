import { Component, computed, effect, inject, input } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { Api } from '../core/api';
import { type RunLink, RunLinks } from '../schedules/run-links';
import { Page } from '../shell/page';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { type NexusRun, type NexusSchedule, refreshOf, summaryOf } from './schedule';
import { NexusRunCard } from './schedule-run';

type RunDetails = {
  run: NexusRun;
  schedule: Omit<NexusSchedule, 'run'> | null;
  current: boolean;
};

@Component({
  imports: [LoadError, NexusRunCard, Page, RunLinks],
  template: `
    <nx-page heading="Ejecución" [back]="back">
      @if (details.value(); as found) {
        <div class="columns">
          <div class="column">
            <nx-nexus-run
              [run]="found.run"
              [action]="found.run.action ?? 'both'"
              [path]="'/admin/nexus/schedules/' + found.schedule?.id"
              [current]="found.current"
              (changed)="details.load()"
              (stale)="details.load()"
            />
          </div>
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
export class NexusRunPage {
  private readonly api = inject(Api);
  readonly id = input.required<string>();
  protected readonly back = {
    path: '/nexus/history',
    label: 'Historial',
    query: inject(ActivatedRoute).snapshot.queryParams,
  };
  protected readonly details = createLoader(() =>
    this.api.get<RunDetails>(`/admin/nexus/schedules/runs/${encodeURIComponent(this.id())}`),
  );
  protected readonly links = computed((): RunLink[] => {
    const { run, schedule } = this.details.value() ?? {};
    if (!run) return [];
    const links: RunLink[] = [
      {
        label: 'Programado',
        value: schedule ? summaryOf(schedule) : 'Borrado',
        path: schedule ? ['/nexus/schedules', schedule.id] : null,
      },
    ];
    if (run.deploymentId) {
      links.push({
        label: 'Despliegue',
        value: run.version ?? 'Nexus',
        path: ['/nexus/deployments', run.deploymentId],
        query: run.state === 'deploying' ? {} : { past: true },
      });
    }
    return links;
  });

  constructor() {
    effect((onCleanup) => {
      const { run } = this.details.value() ?? {};
      if (!run?.unfinished) return;
      const timer = setInterval(() => void this.details.load(), refreshOf(run));
      onCleanup(() => clearInterval(timer));
    });
  }
}
