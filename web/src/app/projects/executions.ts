import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { displayName, relativeTime } from '../core/text';
import type { OperationStatus, OperationSummary } from '../deploy/deployment';
import { Dot, type DotStatus } from '../deploy/dot';
import { longDuration, versionName } from '../deploy/wording';
import { Badge } from '../ui/badge';
import { EnvironmentTag } from '../ui/environment-tag';
import type { StateBadge } from './project-details';

const looks: Record<OperationStatus, { dot: DotStatus; badge: StateBadge }> = {
  waiting: { dot: 'approval', badge: { kind: 'wait', label: 'Por aprobar' } },
  running: { dot: 'running', badge: { kind: 'run', label: 'En curso' } },
  succeeded: { dot: 'succeeded', badge: { kind: 'ok', label: 'Correcto' } },
  failed: { dot: 'failed', badge: { kind: 'bad', label: 'Fallo' } },
  cancelled: { dot: 'stopped', badge: { kind: 'off', label: 'Cancelado' } },
  rejected: { dot: 'stopped', badge: { kind: 'off', label: 'Rechazado' } },
};

@Component({
  selector: 'nx-executions',
  imports: [Badge, Dot, EnvironmentTag, RouterLink],
  template: `
    <div class="has-table">
      <ul class="list">
        @for (row of rows(); track row.id) {
          <li>
            <a class="row" [routerLink]="['/operations', row.id]">
              <nx-dot [status]="row.dot" />
              <span class="lines">
                <span class="label-main mono">{{ row.name }}</span>
                <span class="label-sub">
                  <span class="visually-hidden">{{ row.badge.label }}</span>
                  {{ row.when }}
                </span>
              </span>
              <nx-environment-tag [name]="row.environment" />
              <span class="label-sub">{{ row.duration }}</span>
            </a>
          </li>
        }
      </ul>
      <table class="table">
        <thead>
          <tr>
            <th scope="col">Versión</th>
            <th scope="col">Entorno</th>
            <th scope="col">Cuándo</th>
            <th scope="col">Duración</th>
            <th class="col-state" scope="col">Estado</th>
          </tr>
        </thead>
        <tbody>
          @for (row of rows(); track row.id) {
            <tr>
              <th scope="row">
                <a class="mono" [routerLink]="['/operations', row.id]">{{ row.name }}</a>
              </th>
              <td><nx-environment-tag [name]="row.environment" /></td>
              <td>{{ row.when }}</td>
              <td>{{ row.duration }}</td>
              <td><nx-badge [kind]="row.badge.kind">{{ row.badge.label }}</nx-badge></td>
            </tr>
          }
        </tbody>
      </table>
    </div>
  `,
})
export class Executions {
  readonly operations = input.required<OperationSummary[]>();
  protected readonly rows = computed(() =>
    this.operations().map((operation) => ({
      id: operation.id,
      environment: operation.environment,
      name: versionName(operation),
      when: displayName(relativeTime(operation.createdAt)),
      duration: operation.finishedAt
        ? longDuration(operation.createdAt, operation.finishedAt, Date.now())
        : '',
      ...looks[operation.status],
    })),
  );
}
