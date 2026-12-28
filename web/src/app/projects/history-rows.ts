import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HowDone } from '../nexus/how';
import { Badge } from '../ui/badge';
import { TargetIcon } from '../ui/target-icon';
import {
  badgeOfJourney,
  type HistoryComponent,
  type HistoryEntry,
  momentOfStep,
} from './version-journey';

/** The versions of a week, in a list or in a table when there is room for it. */
@Component({
  selector: 'nx-project-history-rows',
  imports: [Badge, HowDone, RouterLink, TargetIcon],
  template: `
    <ul [class.list]="!plain()" [class.rows]="plain()">
      @for (row of rows(); track row.id) {
        <li>
          <a class="journey-row" [routerLink]="row.path" [queryParamsHandling]="keepFilters()">
            <span class="identity-row">
              <nx-target-icon [target]="row.target" [small]="true" />
              <span class="lines">
                <strong class="label-main" [class.mono]="row.isVersion">{{ row.name }}</strong>
                <span class="label-sub">{{ row.component }}</span>
                @if (row.hit) {
                  <span class="journey-hit">{{ row.hit }}</span>
                }
              </span>
              <nx-badge [kind]="row.badge.kind" [icon]="row.badge.icon">{{ row.badge.label }}</nx-badge>
            </span>
            <span class="journey-lines">
              @for (step of row.steps; track step.name) {
                <span>
                  <span class="label-sub">{{ step.name }}</span>
                  <nx-how [scheduled]="step.scheduled" [author]="step.author" [tellsOutside]="true" />
                  <span class="label-sub">{{ step.moment }}</span>
                </span>
              }
            </span>
          </a>
        </li>
      }
    </ul>
    <table class="table journeys of-project" [class.plain]="plain()">
      <thead>
        <tr>
          <th scope="col">Versión</th>
          <th scope="col">Creada</th>
          <th scope="col">PRE</th>
          <th scope="col">PRO</th>
          <th scope="col">Estado</th>
        </tr>
      </thead>
      <tbody>
        @for (row of rows(); track row.id) {
          <tr>
            <th scope="row">
              <a class="identity-row" [routerLink]="row.path" [queryParamsHandling]="keepFilters()">
                <nx-target-icon [target]="row.target" [small]="true" />
                <span class="lines">
                  <span [class.mono]="row.isVersion">{{ row.name }}</span>
                  <span class="label-sub">{{ row.component }}</span>
                  @if (row.hit) {
                    <span class="journey-hit">{{ row.hit }}</span>
                  }
                </span>
              </a>
            </th>
            @for (cell of row.cells; track $index) {
              <td>
                @if (cell) {
                  <nx-how [scheduled]="cell.scheduled" [author]="cell.author" [tellsOutside]="true" />
                  <span class="label-sub">{{ cell.moment }}</span>
                } @else {
                  <span class="muted" aria-label="No">—</span>
                }
              </td>
            }
            <td>
              <nx-badge [kind]="row.badge.kind" [icon]="row.badge.icon">{{ row.badge.label }}</nx-badge>
            </td>
          </tr>
        }
      </tbody>
    </table>
  `,
})
export class ProjectHistoryRows {
  readonly entries = input.required<HistoryEntry[]>();
  readonly components = input.required<HistoryComponent[]>();
  /** Inside a card, which already has its own edges. */
  readonly plain = input(false);
  protected readonly keepFilters = computed(() => (this.plain() ? '' : 'preserve'));
  protected readonly rows = computed(() => this.entries().map((entry) => this.rowOf(entry)));

  private rowOf(entry: HistoryEntry) {
    const { id, key, name, action, created, places, planned, hit, failure } = entry;
    const component = this.components().find((one) => one.id === entry.component);
    const placeOf = (name: 'pre' | 'pro') =>
      places[name] ?? (planned?.environment === name ? planned : null);
    const cells = [created, placeOf('pre'), placeOf('pro')].map(
      (step) => step && { ...step, moment: momentOfStep(step) },
    );
    const names = [key ? 'Creada' : 'Crear', 'PRE', 'PRO'];
    return {
      id,
      name: name ?? (action === 'deploy' ? 'Desplegar' : 'Crear versión'),
      isVersion: key !== null,
      component: component?.name ?? '',
      target: component?.target ?? 'server',
      hit,
      path: key ? ['/components', entry.component, 'history', key] : ['/schedules/history', id],
      badge: badgeOfJourney(entry, failure),
      cells,
      steps: cells.flatMap((cell, index) => (cell ? { ...cell, name: names[index] } : [])),
    };
  }
}
