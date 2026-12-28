import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { momentText } from '../core/text';
import { Badge } from '../ui/badge';
import { HowDone } from './how';
import { badgeOfJourney, type HistoryEntry, momentOfStep } from './journey';

/** The versions of a week, in a list or in a table when there is room for it. */
@Component({
  selector: 'nx-history-rows',
  imports: [Badge, HowDone, RouterLink],
  template: `
    <ul [class.list]="!plain()" [class.rows]="plain()">
      @for (row of rows(); track row.id) {
        <li>
          <a class="journey-row" [routerLink]="row.path" [queryParamsHandling]="keepFilters()">
            <span class="spread">
              <strong class="label-main">{{ row.name }}</strong>
              <nx-badge [kind]="row.badge.kind" [icon]="row.badge.icon">{{ row.badge.label }}</nx-badge>
            </span>
            <span class="journey-moments">
              @for (step of row.steps; track step.name) {
                <span class="lines">
                  <span class="label-sub">{{ step.name }}</span>
                  <nx-how [scheduled]="step.scheduled" [author]="step.author" />
                  <span class="label-sub">{{ step.moment }}</span>
                </span>
              }
            </span>
          </a>
        </li>
      }
    </ul>
    <table class="table journeys" [class.plain]="plain()">
      <thead>
        <tr>
          <th scope="col">Versión</th>
          <th scope="col">{{ official() ? 'Creada' : 'Publicada' }}</th>
          <th scope="col">Desplegada</th>
          <th scope="col">Estado</th>
        </tr>
      </thead>
      <tbody>
        @for (row of rows(); track row.id) {
          <tr>
            <th scope="row">
              <a class="identity-row" [routerLink]="row.path" [queryParamsHandling]="keepFilters()">
                {{ row.name }}
              </a>
            </th>
            @for (cell of [row.created, row.deployed]; track $index) {
              <td>
                @if (cell) {
                  <nx-how [scheduled]="cell.scheduled" [author]="cell.author" />
                  <span class="label-sub">{{ cell.when }}</span>
                } @else {
                  <span class="muted" aria-label="Sin desplegar">—</span>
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
export class HistoryRows {
  readonly entries = input.required<HistoryEntry[]>();
  readonly official = input.required<boolean>();
  /** Inside a card, which already has its own edges. */
  readonly plain = input(false);
  protected readonly keepFilters = computed(() => (this.plain() ? '' : 'preserve'));
  protected readonly rows = computed(() => this.entries().map((entry) => this.rowOf(entry)));

  private rowOf(entry: HistoryEntry) {
    const { id, version, action, created, deployed, planned } = entry;
    const last = deployed ?? planned;
    const published = this.official() ? 'Creada' : 'Publicada';
    const steps = [
      created && { name: version ? published : 'Crear', step: created },
      last && { name: version && deployed ? 'Desplegada' : 'Desplegar', step: last },
    ];
    return {
      id,
      name: version ?? (action === 'deploy' ? 'Desplegar' : 'Crear versión'),
      path: version ? ['/nexus/versions', version] : ['/nexus/history', id],
      badge: badgeOfJourney(entry, this.official()),
      steps: steps.flatMap((one) =>
        one ? [{ ...one.step, name: one.name, moment: momentOfStep(one.step) }] : [],
      ),
      created: created && { ...created, when: momentOfStep(created) },
      deployed: last && {
        ...last,
        when: deployed ? momentOfStep(last) : `Se desplegará ${momentText(last.at)}`,
      },
    };
  }
}
