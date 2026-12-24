import { Component, computed, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { SetupPage } from '../access/setup-page';
import { Api } from '../core/api';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { FirstSteps } from './first-steps';
import { type Connection, providers } from './providers';

@Component({
  imports: [Badge, Icon, LoadError, RouterLink, SetupPage],
  template: `
    <main class="setup">
      <nx-setup-page heading="Conexiones" [step]="3">
        @if (connections.value(); as all) {
          <ul class="list">
            @for (connection of all; track connection.provider) {
              <li class="row">
                <span class="tile">
                  <nx-icon [name]="providers[connection.provider].icon" [size]="19" />
                </span>
                <span class="lines">
                  <span class="label-main">{{ providers[connection.provider].name }}</span>
                  <span class="label-sub">{{ connection.account ?? 'Sin conectar' }}</span>
                </span>
                @if (connection.account) {
                  <nx-badge kind="ok">Conectado</nx-badge>
                } @else {
                  <a
                    class="button"
                    [routerLink]="['/connections', connection.provider, 'connect']"
                    [attr.aria-label]="'Conectar ' + providers[connection.provider].name"
                  >
                    Conectar
                  </a>
                }
              </li>
            }
          </ul>
        } @else if (connections.failure()) {
          <nx-load-error (retry)="connections.load()" />
        } @else {
          <span class="skeleton block" aria-busy="true"></span>
        }
        <button
          foot
          class="button primary"
          type="button"
          [disabled]="!ready()"
          (click)="createProject()"
        >
          Crear primer proyecto
        </button>
      </nx-setup-page>
    </main>
  `,
})
export class FirstConnections {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly steps = inject(FirstSteps);
  protected readonly providers = providers;
  protected readonly connections = createLoader(() => this.api.get<Connection[]>('/connections'));
  protected readonly ready = computed(() => {
    const github = this.connections.value()?.find(({ provider }) => provider === 'github');
    return !!github && (github.account !== null || !github.integrationConfigured);
  });

  constructor() {
    this.steps.begin();
  }

  protected createProject() {
    this.steps.finish();
    return this.router.navigateByUrl('/projects/new');
  }
}
