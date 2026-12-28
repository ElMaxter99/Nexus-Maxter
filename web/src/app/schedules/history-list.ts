import { Component, computed, inject, input } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { FilterSelect } from '../audit/filter-select';
import { optionsOf, periodNames } from '../audit/filters';
import { ListSkeleton } from '../audit/list-skeleton';
import { MoreEntries } from '../audit/more-entries';
import { NoResults } from '../audit/no-results';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { NeedsConnection } from '../ui/needs-connection';
import type { Option } from '../ui/select-field';

const resultNames = {
  succeeded: 'Correcto',
  failed: 'Fallido',
  unchanged: 'Sin cambios',
  waiting: 'Te espera',
};

/** Only Nexus creates versions that others replace before being deployed. */
const nexusResultNames = { ...resultNames, replaced: 'Sustituida' };

export const knownResult = (result: string | undefined) =>
  result && result in nexusResultNames ? result : undefined;

type Pages = {
  value: () => { entries: unknown[]; total: number; any: boolean } | undefined;
  failure: () => unknown;
  loading: () => boolean;
  load: () => Promise<void>;
  more: () => Promise<void>;
};

/** The filters and the states of a history, around the rows of each one. */
@Component({
  selector: 'nx-history-list',
  imports: [
    FilterSelect,
    Icon,
    ListSkeleton,
    LoadError,
    MoreEntries,
    NeedsConnection,
    NoResults,
    RouterLink,
  ],
  template: `
    @let page = pages().value();
    @if (pages().failure()) {
      <nx-load-error (retry)="pages().load()" />
    } @else if (page && !page.any) {
      <div class="empty">
        <span class="emblem accent"><nx-icon name="clock" [size]="32" /></span>
        <h2>Nada ejecutado</h2>
        <a nxNeedsConnection class="button primary" [routerLink]="programPath()">
          <nx-icon name="plus" [size]="18" />
          Programar
        </a>
      </div>
    } @else {
      <div class="history-filters">
        @if (components(); as names) {
          <nx-filter-select
            class="wide"
            label="Componente"
            [options]="names"
            [value]="component() ?? ''"
            (valueChange)="change({ component: $event })"
          />
        }
        <nx-filter-select
          label="Resultado"
          [options]="results()"
          [value]="result() ?? ''"
          (valueChange)="change({ result: $event })"
        />
        <nx-filter-select
          label="Periodo"
          [options]="periods"
          [value]="period() ?? 'month'"
          (valueChange)="change({ period: $event === 'month' ? '' : $event })"
        />
      </div>
      @if (!page) {
        <nx-list-skeleton />
      } @else if (page.entries.length) {
        <div class="history-rows" [attr.aria-busy]="pages().loading()">
          <ng-content />
        </div>
        <nx-more-entries
          class="centered"
          [shown]="page.entries.length"
          [total]="page.total"
          [loading]="pages().loading()"
          (more)="pages().more()"
        />
      } @else {
        <nx-no-results icon="clock" />
      }
    }
  `,
})
export class HistoryList {
  private readonly router = inject(Router);
  protected readonly results = computed(() => [
    { value: '', label: 'Resultado' },
    ...optionsOf(this.components() ? resultNames : nexusResultNames),
  ]);
  protected readonly periods = optionsOf(periodNames);

  readonly pages = input.required<Pages>();
  readonly programPath = input.required<string>();
  readonly components = input<Option[]>();
  readonly component = input<string>();
  readonly result = input<string>();
  readonly period = input<string>();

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
