import { Component, computed, inject, input } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { FilterSelect } from '../audit/filter-select';
import { optionsOf, periodNames } from '../audit/filters';
import { NoResults } from '../audit/no-results';
import { Api } from '../core/api';
import { Page } from '../shell/page';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { NeedsConnection } from '../ui/needs-connection';
import { Segments } from '../ui/segments';
import { HistoryRows } from './history-rows';
import {
  filterHistory,
  type How,
  howNames,
  type NexusHistory,
  stateNames,
  weeksOf,
} from './journey';

/** Everything that has happened to Nexus, week by week. */
@Component({
  imports: [
    FilterSelect,
    HistoryRows,
    Icon,
    LoadError,
    NeedsConnection,
    NoResults,
    Page,
    RouterLink,
    Segments,
  ],
  template: `
    <nx-page heading="Historial" [back]="{ path: '/nexus', label: 'Nexus' }">
      @let found = history.value();
      @if (history.failure()) {
        <nx-load-error (retry)="history.load()" />
      } @else if (found && !found.entries.length) {
        <div class="empty">
          <span class="emblem accent"><nx-icon name="tag" [size]="32" /></span>
          <h2>Sin versiones</h2>
          @if (found.official) {
            <a nxNeedsConnection class="button primary" routerLink="/nexus/new">
              <nx-icon name="tag" [size]="18" />
              Crear versión
            </a>
          }
        </div>
      } @else {
        <div class="journey-filters">
          <nx-segments
            label="Cómo"
            [options]="ways"
            [value]="chosenWay()"
            (valueChange)="change({ how: $event === 'all' ? '' : $event })"
          />
          <nx-filter-select
            label="Estado"
            [options]="states"
            [value]="state() ?? ''"
            (valueChange)="change({ state: $event })"
          />
          <nx-filter-select
            label="Periodo"
            [options]="periods"
            [value]="period() ?? 'month'"
            (valueChange)="change({ period: $event === 'month' ? '' : $event })"
          />
        </div>
        @if (!found) {
          <div class="journey-weeks" role="status" aria-label="Cargando">
            @for (week of [1, 2]; track week) {
              <div class="stack">
                <span class="skeleton text short"></span>
                <span class="skeleton block"></span>
              </div>
            }
          </div>
        } @else if (weeks().length) {
          <div class="journey-weeks">
            @for (week of weeks(); track week.name) {
              <section class="journey-week">
                <div class="week-head">
                  <h2>{{ week.name }}</h2>
                  <span class="muted">{{ week.summary }}</span>
                </div>
                <nx-history-rows [entries]="week.entries" [official]="found.official" />
              </section>
            }
          </div>
        } @else {
          <nx-no-results />
        }
      }
    </nx-page>
  `,
})
export class NexusHistoryPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);

  readonly how = input<string>();
  readonly state = input<string>();
  readonly period = input<string>();

  protected readonly ways = optionsOf(howNames) as { value: How; label: string }[];
  protected readonly states = [{ value: '', label: 'Estado' }, ...optionsOf(stateNames)];
  protected readonly periods = optionsOf(periodNames);

  protected readonly history = createLoader(() =>
    this.api.get<NexusHistory>('/admin/nexus/history'),
  );
  protected readonly chosenWay = computed((): How => {
    const how = this.how() ?? '';
    return how in howNames ? (how as How) : 'all';
  });
  protected readonly weeks = computed(() => {
    const filters = { how: this.how(), state: this.state(), period: this.period() };
    const isPartial = !!filters.how || !!filters.state;
    return weeksOf(filterHistory(this.history.value()?.entries ?? [], filters)).map((week) => ({
      ...week,
      summary: isPartial && week.summary === 'Sin despliegues' ? '' : week.summary,
    }));
  });

  protected change(changes: Record<string, string>) {
    const queryParams = Object.fromEntries(
      Object.entries(changes).map(([name, value]) => [name, value || null]),
    );
    void this.router.navigate([], {
      queryParams,
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
}
