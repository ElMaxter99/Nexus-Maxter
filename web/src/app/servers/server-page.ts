import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { type Configuration, configurationPath } from '../configuration/configuration';
import { configurationLabel, configurationProblem } from '../configuration/configuration-data';
import { Api } from '../core/api';
import type { EnvironmentName, FullComponent } from '../projects/project-details';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { connectPath } from './link';

@Component({
  imports: [Badge, Icon, LoadError, Page, RouterLink],
  template: `
    <nx-page [heading]="'Servidor de ' + environment().toUpperCase()" [back]="back()">
      @if (page.value(); as current) {
        <div class="column connect">
          @if (current.configuration.server; as server) {
            <dl class="list fact-rows">
              <div>
                <dt><strong>{{ server.name }}</strong></dt>
                <dd><nx-badge kind="ok">Conectado</nx-badge></dd>
              </div>
              <div>
                <dt>Configuración</dt>
                <dd>{{ server.version ? 'Versión ' + server.version : 'Sin aplicar' }}</dd>
              </div>
              <div>
                <dt>Clave</dt>
                <dd class="mono">…{{ key() }}</dd>
              </div>
              <div>
                <dt>Passkey aceptada</dt>
                <dd>{{ server.passkey }}</dd>
              </div>
            </dl>
          } @else {
            <div class="empty small">
              <span class="emblem accent"><nx-icon name="server" [size]="32" /></span>
              <h2>Servidor sin conectar</h2>
            </div>
          }
          <div class="connect-actions">
            <a class="button" [routerLink]="connect()" [queryParams]="{ environment: environment() }">
              <nx-icon name="reload" [size]="18" />
              {{ current.configuration.server ? 'Volver a conectar' : 'Conectar' }}
            </a>
          </div>
        </div>
      } @else if (page.failure()) {
        <nx-load-error [text]="loadProblem(page.failure())" (retry)="page.load()" />
      } @else {
        <div class="column connect" role="status" aria-label="Cargando">
          <span class="skeleton half-block"></span>
        </div>
      }
    </nx-page>
  `,
})
export class ServerPage {
  private readonly api = inject(Api);
  readonly id = input.required<string>();
  readonly environment = input.required<EnvironmentName>();
  protected readonly loadProblem = configurationProblem;
  protected readonly page = createLoader(async () => {
    const [component, configuration] = await Promise.all([
      this.api.get<FullComponent>(`/components/${this.id()}`),
      this.api.get<Configuration>(configurationPath(this.id(), this.environment())),
    ]);
    return { component, configuration };
  });
  protected readonly key = computed(() =>
    this.page.value()?.configuration.recipients.server?.slice(-8),
  );
  protected readonly connect = computed(() => connectPath(this.id()));
  protected readonly back = computed(() => ({
    path: `/components/${this.id()}/configuration`,
    label: configurationLabel(this.page.value()?.component),
    query: { environment: this.environment() },
  }));
}
