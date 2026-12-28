import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { createLoader } from '../ui/loader';
import { ProjectHistoryRows } from './history-rows';
import { isFromThisWeek, type ProjectHistory, summaryOfWeek } from './version-journey';

const SHOWN = 4;

/** The last versions of a project and how this week is going. */
@Component({
  selector: 'nx-project-history-card',
  imports: [ProjectHistoryRows, RouterLink],
  template: `
    <section class="card nexus-history">
      <div class="column-head">
        <h2>Historial</h2>
        <a class="button ghost" [routerLink]="['/projects', projectId(), 'history']">Ver todo</a>
      </div>
      @if (history.value(); as found) {
        <p class="muted week-summary">
          <span>Esta semana</span>
          <span>{{ thisWeek() }}</span>
        </p>
        @if (latest().length) {
          <nx-project-history-rows
            [plain]="true"
            [entries]="latest()"
            [components]="found.components"
          />
        }
      } @else if (history.failure()) {
        <div class="row">
          <span class="lines">No se ha podido cargar</span>
          <button class="button" type="button" (click)="history.load()">Reintentar</button>
        </div>
      } @else {
        <div class="stack tight" role="status" aria-label="Cargando">
          <span class="skeleton text"></span>
          <span class="skeleton half-block"></span>
        </div>
      }
    </section>
  `,
})
export class ProjectHistoryCard {
  private readonly api = inject(Api);
  readonly projectId = input.required<string>();
  protected readonly history = createLoader(() =>
    this.api.get<ProjectHistory>(`/projects/${this.projectId()}/history`),
  );
  private readonly entries = computed(() =>
    (this.history.value()?.entries ?? []).filter(({ state }) => state !== 'unchanged'),
  );
  protected readonly latest = computed(() => this.entries().slice(0, SHOWN));
  protected readonly thisWeek = computed(() =>
    summaryOfWeek(this.entries().filter(isFromThisWeek)),
  );
}
