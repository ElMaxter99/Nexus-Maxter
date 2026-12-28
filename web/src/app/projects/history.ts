import { Component, computed, effect, inject, input, linkedSignal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { FilterSelect } from '../audit/filter-select';
import { optionsOf, periodNames } from '../audit/filters';
import { NoResults } from '../audit/no-results';
import { Api } from '../core/api';
import { Connection } from '../core/connection';
import { Page } from '../shell/page';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { NeedsConnection } from '../ui/needs-connection';
import { Segments } from '../ui/segments';
import { ProjectHistoryRows } from './history-rows';
import type { ProjectDetails } from './project-details';
import {
  filterHistory,
  NO_DEPLOYMENTS,
  type ProjectHistory,
  stateNames,
  type Way,
  wayNames,
  weeksOf,
} from './version-journey';

const TYPING_PAUSE = 300;

/** Everything that has happened to the versions of a project, week by week. */
@Component({
  imports: [
    FilterSelect,
    Icon,
    LoadError,
    NeedsConnection,
    NoResults,
    Page,
    ProjectHistoryRows,
    RouterLink,
    Segments,
  ],
  template: `
    <nx-page heading="Historial" [back]="back()">
      @let found = history.value();
      @if (history.failure()) {
        <nx-load-error (retry)="history.load()" />
      } @else if (found && !found.asked && !found.entries.length) {
        <div class="empty">
          <span class="emblem accent"><nx-icon name="tag" [size]="32" /></span>
          <h2>Sin versiones</h2>
          @if (first(); as next) {
            <a nxNeedsConnection class="button primary" [routerLink]="next.path">
              <nx-icon [name]="next.icon" [size]="18" />
              {{ next.label }}
            </a>
          }
        </div>
      } @else {
        <div class="journey-filters of-project">
          <nx-segments
            label="Cómo"
            [options]="ways"
            [value]="chosenWay()"
            (valueChange)="change({ how: $event === 'all' ? '' : $event })"
          />
          <input
            #box
            class="input"
            type="search"
            aria-label="Buscar"
            placeholder="Función o versión"
            [value]="typed()"
            (input)="typed.set(box.value)"
          />
          <nx-filter-select
            label="Componente"
            [options]="components()"
            [value]="component() ?? ''"
            (valueChange)="change({ component: $event })"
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
        @if (!found || found.asked !== asked()) {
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
                <nx-project-history-rows [entries]="week.entries" [components]="found.components" />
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
export class HistoryPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly connection = inject(Connection);

  readonly projectId = input.required<string>();
  readonly how = input<string>();
  readonly component = input<string>();
  readonly state = input<string>();
  readonly period = input<string>();
  readonly search = input<string>();

  protected readonly ways = optionsOf(wayNames) as { value: Way; label: string }[];
  protected readonly states = [{ value: '', label: 'Estado' }, ...optionsOf(stateNames)];
  protected readonly periods = optionsOf(periodNames);

  protected readonly asked = computed(() => this.search() ?? '');
  private sent = '';
  /** What is being typed stays as it is when its own search arrives. */
  protected readonly typed = linkedSignal<string, string>({
    source: this.asked,
    computation: (asked, previous) => (previous && asked === this.sent ? previous.value : asked),
  });
  private readonly project = createLoader(() =>
    this.api.get<ProjectDetails>(`/projects/${this.projectId()}`),
  );
  protected readonly history = createLoader(async () => {
    let asked: string;
    let found: ProjectHistory;
    do {
      asked = this.asked();
      found = await this.read(asked);
    } while (asked !== this.asked());
    return { ...found, asked };
  });
  protected readonly back = computed(() => ({
    path: `/projects/${this.projectId()}`,
    label: this.project.value()?.name ?? 'Proyecto',
  }));
  protected readonly components = computed(() => [
    { value: '', label: 'Componente' },
    ...(this.history.value()?.components ?? []).map(({ id, name }) => ({ value: id, label: name })),
  ]);
  /** Only what is deployed with workflows has versions of its own. */
  protected readonly first = computed(() => {
    const components = this.history.value()?.components ?? [];
    const versioned = components.find(({ target }) => target === 'server');
    if (versioned) {
      const path = ['/components', versioned.id, 'versions', 'new'];
      return { path, label: 'Crear versión', icon: 'tag' } as const;
    }
    const [any] = components;
    return any && ({ path: ['/components', any.id], label: 'Desplegar', icon: 'rocket' } as const);
  });
  protected readonly chosenWay = computed((): Way => {
    const how = this.how() ?? '';
    return how in wayNames ? (how as Way) : 'all';
  });
  protected readonly weeks = computed(() => {
    const { entries = [] } = this.history.value() ?? {};
    const filters = {
      how: this.how(),
      component: this.component(),
      state: this.state(),
      period: this.period(),
    };
    const isPartial = !!filters.how || !!filters.state || !!this.asked();
    return weeksOf(filterHistory(entries, filters)).map((week) => ({
      ...week,
      summary: isPartial && week.summary === NO_DEPLOYMENTS ? '' : week.summary,
    }));
  });

  constructor() {
    effect((onCleanup) => {
      const search = this.typed().trim();
      if (search === untracked(this.asked)) return;
      const typing = setTimeout(() => {
        this.sent = search;
        this.change({ search });
      }, TYPING_PAUSE);
      onCleanup(() => clearTimeout(typing));
    });
    let last: string | undefined;
    effect(() => {
      const asked = this.asked();
      if (last !== undefined && asked !== last) untracked(() => void this.history.load());
      last = asked;
    });
  }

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

  /** The API reads a few changes from GitHub each time, so it is asked again until it has them all. */
  private async read(search: string): Promise<ProjectHistory> {
    const query = search && `?${new URLSearchParams({ search })}`;
    const path = `/projects/${this.projectId()}/history${query}`;
    let found = await this.api.get<ProjectHistory>(path);
    while (found.incomplete && search === this.asked() && !this.connection.away()) {
      found = await this.api.get<ProjectHistory>(path);
    }
    return found;
  }
}
