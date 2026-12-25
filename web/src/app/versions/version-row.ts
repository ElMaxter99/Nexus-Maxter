import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { Icon } from '../ui/icon';
import { createLoader } from '../ui/loader';
import { listNames, type VersionSettings } from './version';

@Component({
  selector: 'nx-version-row',
  imports: [Icon, RouterLink],
  host: { class: 'column' },
  template: `
    <h2>Versiones</h2>
    <div class="list">
      <a class="row" [routerLink]="['/components', id(), 'settings', 'versions']">
        <span class="lines">
          @if (settings.value(); as current) {
            <span class="label-main mono">
              {{ current.source }}
              @if (current.target !== current.source) {
                › {{ current.target }}
              }
            </span>
            @if (current.align.length) {
              <span class="label-sub">Alinea {{ aligned() }}</span>
            }
          } @else if (settings.value() === null) {
            <span class="label-main">Sin configurar</span>
          } @else if (settings.failure()) {
            <span class="label-main">Sin datos</span>
          } @else {
            <span class="skeleton text" aria-busy="true"></span>
          }
        </span>
        <nx-icon class="chevron" name="chevron" [size]="18" />
      </a>
    </div>
  `,
})
export class VersionRow {
  private readonly api = inject(Api);
  readonly id = input.required<string>();
  protected readonly settings = createLoader(() =>
    this.api.get<VersionSettings | null>(`/components/${this.id()}/version/summary`),
  );
  protected readonly aligned = computed(() => listNames(this.settings.value()?.align ?? []));
}
