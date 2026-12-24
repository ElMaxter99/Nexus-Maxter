import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { providers } from '../connections/providers';
import { Api } from '../core/api';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';

const integrations = [
  { ...providers.github, detail: 'App instalable', provider: 'github' },
  { ...providers.vercel, detail: 'Inicio de sesión', provider: 'vercel' },
  { ...providers.render, detail: 'Clave de cada usuario', provider: undefined },
  { ...providers.npm, detail: 'Datos públicos', provider: undefined },
];

@Component({
  imports: [Badge, Icon, LoadError, Page, RouterLink],
  template: `
    <nx-page heading="Integraciones">
      @if (rows(); as all) {
        <ul class="list">
          @for (row of all; track row.name) {
            <li>
              @if (row.provider) {
                <a class="row" [routerLink]="['/integrations', row.provider]">
                  <span class="tile"><nx-icon [name]="row.icon" [size]="19" /></span>
                  <span class="lines">
                    <span class="label-main">{{ row.name }}</span>
                    <span class="label-sub">{{ row.detail }}</span>
                  </span>
                  <nx-badge [kind]="row.active ? 'ok' : 'wait'">
                    {{ row.active ? 'Activa' : 'Pendiente' }}
                  </nx-badge>
                  <nx-icon class="chevron" name="chevron" [size]="18" />
                </a>
              } @else {
                <div class="row">
                  <span class="tile"><nx-icon [name]="row.icon" [size]="19" /></span>
                  <span class="lines">
                    <span class="label-main">{{ row.name }}</span>
                    <span class="label-sub">{{ row.detail }}</span>
                  </span>
                  <nx-badge kind="ok">Activa</nx-badge>
                </div>
              }
            </li>
          }
        </ul>
      } @else if (stored.failure()) {
        <nx-load-error text="No se han podido cargar" (retry)="stored.load()" />
      } @else {
        <ul class="list" aria-busy="true">
          @for (row of [1, 2, 3, 4]; track row) {
            <li class="row">
              <span class="skeleton tile"></span>
              <span class="lines stack tight">
                <span class="skeleton text"></span>
                <span class="skeleton text short"></span>
              </span>
            </li>
          }
        </ul>
      }
    </nx-page>
  `,
})
export class Integrations {
  private readonly api = inject(Api);
  protected readonly stored = createLoader(() =>
    this.api.get<{ provider: string; configured: boolean }[]>('/admin/integrations'),
  );
  protected readonly rows = computed(() => {
    const stored = this.stored.value();
    return (
      stored &&
      integrations.map((integration) => ({
        ...integration,
        active: stored.some(
          ({ provider, configured }) => configured && provider === integration.provider,
        ),
      }))
    );
  });
}
