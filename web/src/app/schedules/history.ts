import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { startOf } from '../audit/filters';
import { createPages } from '../audit/pages';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { EnvironmentTag } from '../ui/environment-tag';
import { type Target, TargetIcon } from '../ui/target-icon';
import { HistoryList, knownResult } from './history-list';
import { outcomeOf, type PastRun } from './run';
import { type Action, actionNames, type EnvironmentName, pastMoment } from './schedule';
import { ScheduleTabs } from './schedule-tabs';

type Entry = Omit<PastRun, 'action'> & {
  component: string;
  target: Target;
  action: Action | null;
  environment: EnvironmentName | null;
  endedAt: string;
};
type History = {
  entries: Entry[];
  total: number;
  any: boolean;
  components: { id: string; name: string }[];
};

@Component({
  imports: [Badge, EnvironmentTag, HistoryList, Page, RouterLink, ScheduleTabs, TargetIcon],
  template: `
    <nx-page heading="Programados">
      <nx-schedule-tabs />
      <nx-history-list
        [pages]="history"
        programPath="/schedules/new"
        [components]="components()"
        [component]="component()"
        [result]="result()"
        [period]="period()"
      >
        <ul class="list">
          @for (run of rows(); track run.id) {
            <li>
              <a class="row" [routerLink]="[run.id]" queryParamsHandling="preserve">
                <nx-target-icon [target]="run.target" />
                <span class="lines">
                  <span class="label-main">{{ run.component }}</span>
                  <span class="label-sub">
                    @if (run.tag) {
                      <span class="mono">{{ run.tag }}</span>
                    } @else {
                      {{ run.what }}
                    }
                    @if (run.environment) {
                      · {{ run.environment.toUpperCase() }}
                    }
                  </span>
                  <span class="label-sub">{{ run.moment }}</span>
                </span>
                <nx-badge [kind]="run.outcome.kind" [icon]="run.outcome.icon">{{
                  run.outcome.label
                }}</nx-badge>
              </a>
            </li>
          }
        </ul>
        <table class="table history">
          <thead>
            <tr>
              <th scope="col">Componente</th>
              <th scope="col">Qué</th>
              <th scope="col">Versión</th>
              <th scope="col">Entorno</th>
              <th scope="col">Cuándo</th>
              <th scope="col">Resultado</th>
            </tr>
          </thead>
          <tbody>
            @for (run of rows(); track run.id) {
              <tr>
                <th scope="row">
                  <a class="identity-row" [routerLink]="[run.id]" queryParamsHandling="preserve">
                    <nx-target-icon [target]="run.target" />
                    {{ run.component }}
                  </a>
                </th>
                <td>{{ run.what }}</td>
                <td class="mono">{{ run.tag }}</td>
                <td>
                  @if (run.environment; as environment) {
                    <nx-environment-tag [name]="environment" />
                  }
                </td>
                <td class="muted">{{ run.moment }}</td>
                <td>
                  <nx-badge [kind]="run.outcome.kind" [icon]="run.outcome.icon">{{
                    run.outcome.label
                  }}</nx-badge>
                </td>
              </tr>
            }
          </tbody>
        </table>
      </nx-history-list>
    </nx-page>
  `,
})
export class ScheduleHistory {
  readonly component = input<string>();
  readonly result = input<string>();
  readonly period = input<string>();

  protected readonly history = createPages<History>(
    '/schedules/runs',
    computed(() => ({
      component: this.component(),
      result: knownResult(this.result()),
      since: startOf(this.period()).toISOString(),
    })),
  );
  protected readonly components = computed(() => [
    { value: '', label: 'Componente' },
    ...(this.history.value()?.components ?? []).map(({ id, name }) => ({ value: id, label: name })),
  ]);
  protected readonly rows = computed(() =>
    (this.history.value()?.entries ?? []).map((run) => ({
      ...run,
      what: actionNames[run.action ?? 'create'],
      moment: pastMoment(run.endedAt),
      outcome: outcomeOf(run),
    })),
  );
}
