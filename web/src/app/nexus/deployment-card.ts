import { Component, computed, input } from '@angular/core';
import type { StageStatus } from '../deploy/deployment';
import { Dot } from '../deploy/dot';
import { Badge } from '../ui/badge';
import type { Phase } from './nexus';

const names = {
  check: 'Comprobar la versión',
  prepare: 'Preparar Nexus',
  database: 'Actualizar la base de datos',
  publish: 'Publicar',
  verify: 'Comprobar que responde',
} as const;

const statusNames: Record<StageStatus, string> = {
  waiting: 'Pendiente',
  running: 'En curso',
  succeeded: 'Hecho',
  failed: 'Ha fallado',
  skipped: 'Sin hacer',
};

@Component({
  selector: 'nx-deployment-card',
  imports: [Badge, Dot],
  template: `
    <div class="card version-card-wide">
      <div class="version-line">
        <h2 class="version-number">{{ from() ? from() + ' → ' + to() : to() }}</h2>
        @if (failed()) {
          <nx-badge kind="bad">Fallida</nx-badge>
        } @else if (done()) {
          <nx-badge kind="ok">Desplegada</nx-badge>
        } @else {
          <nx-badge kind="run">{{ label() }}</nx-badge>
        }
      </div>
      <ng-content select="dl" />
      @if (!failed() && !done()) {
        <div class="stack tight">
          <div class="progress-status">
            <span role="status">Paso {{ current() }} de {{ phases().length }}</span>
            <span class="muted">{{ elapsed() }}</span>
          </div>
          <div
            class="progress accent"
            role="progressbar"
            aria-valuemin="0"
            [attr.aria-label]="label()"
            [attr.aria-valuemax]="phases().length"
            [attr.aria-valuenow]="current() - 1"
          >
            <span [style.width.%]="((current() - 0.5) / phases().length) * 100"></span>
          </div>
        </div>
      }
      <ol class="checks phases">
        @for (phase of phases(); track phase.name) {
          <li>
            <nx-dot [status]="phase.status" />
            <span class="lines" [class.muted]="phase.status === 'waiting'">
              {{ phase.name === 'create' ? 'Crear ' + to() : names[phase.name] }}
            </span>
            <span class="phase-status">{{ statusNames[phase.status] }}</span>
          </li>
        }
        @if (returnedTo(); as version) {
          <li>
            <nx-dot status="succeeded" />
            <span class="lines">Volver a {{ version }}</span>
            <span class="phase-status">Hecho</span>
          </li>
        }
      </ol>
      <ng-content />
    </div>
  `,
})
export class DeploymentCard {
  readonly from = input.required<string | null>();
  readonly to = input.required<string>();
  readonly label = input.required<string>();
  readonly phases = input.required<Phase[]>();
  readonly elapsed = input('');
  readonly failed = input(false);
  readonly done = input(false);
  readonly returnedTo = input<string | null>(null);
  protected readonly names = names;
  protected readonly statusNames = statusNames;
  protected readonly current = computed(() => {
    const phases = this.phases();
    const done = phases.filter(({ status }) => status === 'succeeded').length;
    return Math.min(done + 1, phases.length);
  });
}
