import { Component, inject, input } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { Api } from '../core/api';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { type ActionDetails, areaNames, resultBadges } from './recorded-action';
import { when } from './sent-mail';

@Component({
  imports: [Badge, LoadError, Page],
  template: `
    <nx-page [heading]="action.value()?.summary ?? 'Acción'" [back]="back">
      @if (action.value(); as current) {
        <div class="narrow-stack">
          <dl class="card data">
            @if (current.user; as user) {
              <div>
                <dt>Quién</dt>
                <dd>{{ user.username }}</dd>
              </div>
            }
            <div>
              <dt>Área</dt>
              <dd>{{ areas[current.area] }}</dd>
            </div>
            <div>
              <dt>Fecha</dt>
              <dd>{{ when(current.createdAt) }}</dd>
            </div>
            <div>
              <dt>Resultado</dt>
              <dd>
                <nx-badge [kind]="badges[current.status].kind">
                  {{ badges[current.status].label }}
                </nx-badge>
              </dd>
            </div>
            @if (current.device) {
              <div>
                <dt>Dispositivo</dt>
                <dd>{{ current.device }}</dd>
              </div>
            }
            @if (current.place) {
              <div>
                <dt>Lugar</dt>
                <dd>{{ current.place }}</dd>
              </div>
            }
          </dl>
          @if (current.change; as change) {
            <section class="card">
              <h2>Cambio</h2>
              <dl class="data">
                <div>
                  <dt>Antes</dt>
                  <dd>{{ change.before }}</dd>
                </div>
                <div>
                  <dt>Ahora</dt>
                  <dd>{{ change.after }}</dd>
                </div>
              </dl>
            </section>
          }
        </div>
      } @else if (action.failure()) {
        <nx-load-error (retry)="action.load()" />
      } @else {
        <div class="narrow-stack" role="status" aria-label="Cargando">
          <span class="skeleton block"></span>
        </div>
      }
    </nx-page>
  `,
})
export class AuditAction {
  private readonly api = inject(Api);
  readonly id = input.required<string>();
  protected readonly areas = areaNames;
  protected readonly badges = resultBadges;
  protected readonly when = when;
  protected readonly back = {
    path: '/audit/activity',
    label: 'Auditoría',
    query: inject(ActivatedRoute).snapshot.queryParams,
  };
  protected readonly action = createLoader(() =>
    this.api.get<ActionDetails>(`/admin/audit/activity/${encodeURIComponent(this.id())}`),
  );
}
