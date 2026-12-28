import { Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { displayName, relativeTime } from '../core/text';
import type { OperationSummary, Version } from '../deploy/deployment';
import { Dot, type DotStatus } from '../deploy/dot';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { NeedsConnection } from '../ui/needs-connection';
import { type Deployment, type StateBadge, versionLabel } from './project-details';

const looks: Record<Deployment['status'], { dot: DotStatus; badge: StateBadge }> = {
  running: { dot: 'running', badge: { kind: 'run', label: 'Desplegando' } },
  succeeded: { dot: 'succeeded', badge: { kind: 'ok', label: 'Correcto' } },
  failed: { dot: 'failed', badge: { kind: 'bad', label: 'Fallo' } },
  cancelled: { dot: 'stopped', badge: { kind: 'off', label: 'Cancelado' } },
};

@Component({
  selector: 'nx-deployment-history',
  imports: [NeedsConnection, Badge, Dot, Icon, RouterLink],
  template: `
    <div class="has-table">
      <ul class="list">
        @for (row of rows(); track row.id) {
          <li>
            <a class="row" [routerLink]="row.link">
              <nx-dot [status]="row.dot" />
              <span class="lines">
                <span class="label-main">{{ row.title || row.label }}</span>
                <span class="label-sub">
                  <span class="visually-hidden">{{ row.badge.label }}</span>
                  {{ row.label }} · {{ row.when }}
                </span>
              </span>
              @if (row.active) {
                <nx-badge kind="ok">Activa</nx-badge>
              }
              @if (row.link) {
                <nx-icon class="muted" name="chevron" [size]="18" />
              }
            </a>
            @if (row.returns; as version) {
              <button nxNeedsConnection class="button row-action" type="button" (click)="goBack.emit(version)">
                <nx-icon name="retry" [size]="18" />
                Volver a esta versión
              </button>
            }
          </li>
        }
      </ul>
      <table class="table">
        <thead>
          <tr>
            <th class="col-version" scope="col">Versión</th>
            <th scope="col">Novedades</th>
            <th class="col-when" scope="col">Cuándo</th>
            <th class="col-active" scope="col">Estado</th>
            <th class="col-action" scope="col">Acción</th>
          </tr>
        </thead>
        <tbody>
          @for (row of rows(); track row.id) {
            <tr>
              <th class="mono" scope="row">
                @if (row.link) {
                  <a [routerLink]="row.link">{{ row.label }}</a>
                } @else {
                  {{ row.label }}
                }
              </th>
              <td>{{ row.title }}</td>
              <td>{{ row.when }}</td>
              <td>
                @if (row.active) {
                  <nx-badge kind="ok">Activa</nx-badge>
                } @else if (row.badge.kind === 'ok') {
                  <span class="visually-hidden">{{ row.badge.label }}</span>
                } @else {
                  <nx-badge [kind]="row.badge.kind">{{ row.badge.label }}</nx-badge>
                }
              </td>
              <td>
                @if (row.returns; as version) {
                  <button nxNeedsConnection class="button" type="button" (click)="goBack.emit(version)">
                    <nx-icon name="retry" [size]="18" />
                    Volver a esta versión
                  </button>
                }
              </td>
            </tr>
          }
        </tbody>
      </table>
    </div>
  `,
})
export class DeploymentHistory {
  readonly componentId = input.required<string>();
  readonly deployments = input.required<Deployment[]>();
  readonly versions = input<Version[]>([]);
  readonly operations = input<OperationSummary[]>([]);
  readonly goBack = output<Version>();
  protected readonly rows = computed(() =>
    this.deployments().map((deployment) => ({
      ...deployment,
      ...looks[deployment.status],
      label: versionLabel(deployment, deployment.environment),
      when: displayName(relativeTime(deployment.createdAt)),
      link: this.linkOf(deployment),
      returns: this.versions().find(
        ({ number, active, returnMethod }) =>
          number === deployment.number &&
          !active &&
          (returnMethod === 'instant' || returnMethod === 'workflow'),
      ),
    })),
  );

  private linkOf({ environment, version, number, commit, status }: Deployment) {
    const key = version ?? commit;
    if (number && key) return ['/components', this.componentId(), 'history', key];
    const operation = this.operations().find(
      (candidate) =>
        candidate.environment === environment &&
        candidate.commit === commit &&
        candidate.status === status,
    );
    return operation ? ['/operations', operation.id] : null;
  }
}
