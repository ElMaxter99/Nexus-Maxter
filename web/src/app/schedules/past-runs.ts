import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import type { BadgeText } from './schedule';

type Row = { id: string; day: string; version: string | null; outcome: BadgeText };

/** How a schedule ended the last times, each one with its page in the history. */
@Component({
  selector: 'nx-past-runs',
  imports: [Badge, Icon, RouterLink],
  template: `
    <div class="column-head">
      <h2>Últimas veces</h2>
      <a class="button ghost" [routerLink]="historyPath()" [queryParams]="query()">Ver todas</a>
    </div>
    <ul class="list past-runs">
      @for (run of runs(); track run.id) {
        <li>
          <a class="row" [routerLink]="[path(), run.id]">
            <span class="muted">{{ run.day }}</span>
            <span class="lines mono">{{ run.version }}</span>
            <nx-badge [kind]="run.outcome.kind" [icon]="run.outcome.icon">{{
              run.outcome.label
            }}</nx-badge>
            <nx-icon class="chevron" name="chevron" [size]="16" />
          </a>
        </li>
      }
    </ul>
  `,
})
export class PastRuns {
  readonly runs = input.required<Row[]>();
  /** Where each one is told. */
  readonly path = input.required<string>();
  readonly historyPath = input.required<string>();
  readonly query = input.required<Record<string, string>>();
}
