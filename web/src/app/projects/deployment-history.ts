import { Component, computed, input } from '@angular/core';
import { displayName, relativeTime } from '../core/text';
import { Badge, badgeIcons } from '../ui/badge';
import { Icon } from '../ui/icon';
import { type Deployment, type StateBadge, versionLabel } from './project-details';

const statusBadges: Record<Deployment['status'], StateBadge> = {
  running: { kind: 'run', label: 'Desplegando' },
  succeeded: { kind: 'ok', label: 'Correcto' },
  failed: { kind: 'bad', label: 'Fallo' },
  cancelled: { kind: 'off', label: 'Cancelado' },
};

@Component({
  selector: 'nx-deployment-history',
  imports: [Badge, Icon],
  template: `
    <div class="has-table">
      <ul class="list">
        @for (deployment of rows(); track deployment.id) {
          <li class="row">
            <span class="dot" [class]="deployment.status.kind">
              <nx-icon [name]="icons[deployment.status.kind]" [size]="15" [weight]="2.25" />
            </span>
            <span class="lines">
              <span class="label-main">{{ deployment.title || deployment.label }}</span>
              <span class="label-sub">
                <span class="visually-hidden">{{ deployment.status.label }}</span>
                {{ deployment.label }} · {{ deployment.when }}
              </span>
            </span>
            @if (deployment.active) {
              <nx-badge kind="ok">Activa</nx-badge>
            }
          </li>
        }
      </ul>
      <table class="table">
        <thead>
          <tr>
            <th class="col-version" scope="col">Versión</th>
            <th scope="col">Novedades</th>
            <th class="col-access" scope="col">Cuándo</th>
            <th class="col-state" scope="col">Estado</th>
          </tr>
        </thead>
        <tbody>
          @for (deployment of rows(); track deployment.id) {
            <tr>
              <th class="mono" scope="row">{{ deployment.label }}</th>
              <td>{{ deployment.title }}</td>
              <td>{{ deployment.when }}</td>
              <td>
                @if (deployment.active) {
                  <nx-badge kind="ok">Activa</nx-badge>
                } @else if (deployment.status.kind === 'ok') {
                  <span class="visually-hidden">{{ deployment.status.label }}</span>
                } @else {
                  <nx-badge [kind]="deployment.status.kind">{{ deployment.status.label }}</nx-badge>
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
  protected readonly icons = badgeIcons;
  readonly deployments = input.required<Deployment[]>();
  protected readonly rows = computed(() =>
    this.deployments().map((deployment) => ({
      ...deployment,
      label: versionLabel(deployment, deployment.environment),
      when: displayName(relativeTime(deployment.createdAt)),
      status: statusBadges[deployment.status],
    })),
  );
}
