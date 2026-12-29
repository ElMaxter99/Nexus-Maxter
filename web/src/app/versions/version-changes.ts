import { Component, computed, input, output, signal } from '@angular/core';
import type { ReleaseNotes } from '../deploy/deployment';
import { Dot } from '../deploy/dot';
import { changesOf } from '../nexus/nexus';
import { Icon } from '../ui/icon';
import { NeedsConnection } from '../ui/needs-connection';
import { Note } from '../ui/note';

const SHOWN = 5;

/** What goes into a version. Without notes yet it is loading, and null when GitHub did not tell. */
@Component({
  selector: 'nx-version-changes',
  imports: [Dot, Icon, NeedsConnection, Note],
  template: `
    <section class="card version-changes" [attr.aria-busy]="notes() === undefined">
      <div class="identity-row">
        <h2>Cambios</h2>
        @if (changes().length) {
          <span class="muted">{{ changes().length }}{{ notes()?.truncated ? '+' : '' }}</span>
        }
      </div>
      @if (notes() === undefined) {
        <div role="status" aria-label="Cargando los cambios">
          <ul class="version-notes" aria-hidden="true">
            @for (row of [1, 2, 3, 4, 5]; track row) {
              <li>
                <span class="kind"><span class="skeleton text"></span></span>
                <span class="lines"><span class="skeleton text"></span></span>
              </li>
            }
          </ul>
        </div>
      } @else if (notes() === null) {
        <nx-note kind="bad">
          GitHub no responde
          <button action class="button" type="button" nxNeedsConnection (click)="retry.emit()">
            <nx-icon name="reload" [size]="18" />
            Reintentar
          </button>
        </nx-note>
      } @else if (changes().length) {
        <ul class="version-notes" id="version-changes" aria-label="Cambios">
          @for (change of shown(); track $index) {
            <li>
              <span class="kind" [class.feature]="change.kind === 'Función'">{{ change.kind }}</span>
              <span class="lines">{{ change.title }}</span>
            </li>
          }
        </ul>
      } @else {
        <p class="nothing-new">
          <nx-dot status="passed" />
          <strong>{{ since() ? 'Todo está en ' + since() : 'Sin cambios' }}</strong>
        </p>
      }
      @if (changes().length || notes() === null) {
        <div class="version-changes-actions">
          @if (hidden()) {
            <button
              class="button ghost"
              type="button"
              aria-controls="version-changes"
              [attr.aria-expanded]="open()"
              (click)="open.set(!open())"
            >
              {{ open() ? 'Ver menos' : 'Ver ' + hidden() + ' más' }}
            </button>
          }
          <a class="button ghost" [href]="url()" target="_blank" rel="noopener">
            <nx-icon name="external" [size]="18" />
            Ver en GitHub
          </a>
        </div>
      }
    </section>
  `,
})
export class VersionChanges {
  readonly notes = input.required<ReleaseNotes | null | undefined>();
  readonly since = input<string | null>(null);
  readonly url = input.required<string>();
  readonly retry = output<void>();

  protected readonly open = signal(false);
  protected readonly changes = computed(() => changesOf(this.notes() ?? null));
  protected readonly hidden = computed(() => Math.max(0, this.changes().length - SHOWN));
  protected readonly shown = computed(() =>
    this.open() ? this.changes() : this.changes().slice(0, SHOWN),
  );
}
