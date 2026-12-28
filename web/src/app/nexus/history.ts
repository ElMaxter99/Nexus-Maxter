import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { startOf } from '../audit/filters';
import { createPages } from '../audit/pages';
import { HistoryList, knownResult } from '../schedules/history-list';
import { type Action, actionNames, pastMoment } from '../schedules/schedule';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import type { IconName } from '../ui/icons';
import { type NexusRun, outcomeOf } from './schedule';

type Entry = NexusRun & { action: Action; endedAt: string };
type History = { entries: Entry[]; total: number; any: boolean };

const actionIcons: Record<Action, IconName> = {
  create: 'tag',
  deploy: 'rocket',
  both: 'package',
};

@Component({
  imports: [Badge, HistoryList, Icon, Page, RouterLink],
  template: `
    <nx-page heading="Historial" [back]="{ path: '/nexus', label: 'Nexus' }">
      <nx-history-list
        [pages]="history"
        programPath="/nexus/schedules/new"
        [result]="result()"
        [period]="period()"
      >
        <ul class="list">
          @for (run of rows(); track run.id) {
            <li>
              <a class="row" [routerLink]="[run.id]" queryParamsHandling="preserve">
                <span class="tile"><nx-icon [name]="run.icon" [size]="19" /></span>
                <span class="lines">
                  <span class="label-main">{{ run.what }}</span>
                  @if (run.version) {
                    <span class="label-sub mono">{{ run.version }}</span>
                  }
                  <span class="label-sub">{{ run.moment }}</span>
                </span>
                <nx-badge [kind]="run.outcome.kind" [icon]="run.outcome.icon">{{
                  run.outcome.label
                }}</nx-badge>
              </a>
            </li>
          }
        </ul>
        <table class="table history of-nexus">
          <thead>
            <tr>
              <th scope="col">Qué</th>
              <th scope="col">Versión</th>
              <th scope="col">Cuándo</th>
              <th scope="col">Resultado</th>
            </tr>
          </thead>
          <tbody>
            @for (run of rows(); track run.id) {
              <tr>
                <th scope="row">
                  <a class="identity-row" [routerLink]="[run.id]" queryParamsHandling="preserve">
                    <span class="tile"><nx-icon [name]="run.icon" [size]="19" /></span>
                    {{ run.what }}
                  </a>
                </th>
                <td class="mono">{{ run.version }}</td>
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
export class NexusHistory {
  readonly result = input<string>();
  readonly period = input<string>();

  protected readonly history = createPages<History>(
    '/admin/nexus/schedules/runs',
    computed(() => ({
      result: knownResult(this.result()),
      since: startOf(this.period()).toISOString(),
    })),
  );
  protected readonly rows = computed(() =>
    (this.history.value()?.entries ?? []).map((run) => ({
      ...run,
      icon: actionIcons[run.action],
      what: actionNames[run.action],
      moment: pastMoment(run.endedAt),
      outcome: outcomeOf(run),
    })),
  );
}
