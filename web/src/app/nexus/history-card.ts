import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { createLoader } from '../ui/loader';
import { HistoryRows } from './history-rows';
import { isThisWeek, type NexusHistory, summaryOfWeek } from './journey';

const SHOWN = 4;

/** The last versions of Nexus and how this week is going. */
@Component({
  selector: 'nx-history-card',
  imports: [HistoryRows, RouterLink],
  template: `
    <section class="card nexus-history">
      <div class="column-head">
        <h2>Historial</h2>
        <a class="button ghost" routerLink="/nexus/history">Ver todo</a>
      </div>
      @if (history.value(); as found) {
        <p class="muted week-summary">
          <span>Esta semana</span>
          <span>{{ thisWeek() }}</span>
        </p>
        @if (latest().length) {
          <nx-history-rows [plain]="true" [entries]="latest()" [official]="found.official" />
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
export class HistoryCard {
  private readonly api = inject(Api);
  protected readonly history = createLoader(() =>
    this.api.get<NexusHistory>('/admin/nexus/history'),
  );
  private readonly entries = computed(() =>
    (this.history.value()?.entries ?? []).filter(({ state }) => state !== 'unchanged'),
  );
  protected readonly latest = computed(() => this.entries().slice(0, SHOWN));
  protected readonly thisWeek = computed(() =>
    summaryOfWeek(this.entries().filter((entry) => isThisWeek(entry))),
  );
}
