import { Component, computed, inject } from '@angular/core';
import { Api } from '../core/api';
import { Page } from '../shell/page';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { type NexusStatus, rowsOf } from './nexus';
import { VersionLine } from './version-line';
import { VersionNotes } from './version-notes';

@Component({
  imports: [Icon, LoadError, Page, VersionLine, VersionNotes],
  template: `
    <nx-page heading="Versiones" [back]="{ path: '/nexus', label: 'Nexus' }">
      @if (rows(); as all) {
        <ul class="list version-history">
          @for (row of all; track row.version; let first = $first) {
            <li>
              @if (row.changes) {
                <details [open]="first">
                  <summary class="row">
                    <nx-version-line [row]="row" />
                    <nx-icon class="chevron" name="chevron" [size]="18" />
                  </summary>
                  <nx-version-notes [notes]="row.notes" />
                </details>
              } @else {
                <div class="row"><nx-version-line [row]="row" /></div>
              }
            </li>
          } @empty {
            <li class="row muted">Sin versiones</li>
          }
        </ul>
      } @else if (failed()) {
        <nx-load-error text="No se han podido cargar" (retry)="status.load()" />
      } @else {
        <div class="version-history" role="status" aria-label="Cargando">
          <span class="skeleton block"></span>
        </div>
      }
    </nx-page>
  `,
})
export class VersionsPage {
  private readonly api = inject(Api);
  protected readonly status = createLoader(() => this.api.get<NexusStatus>('/admin/nexus'));
  protected readonly failed = computed(
    () => !!this.status.failure() || !!this.status.value()?.obstacle,
  );
  protected readonly rows = computed(() => {
    const status = this.status.value();
    return status && !this.failed() ? rowsOf(status) : undefined;
  });
}
