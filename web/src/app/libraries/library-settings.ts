import { Component, computed, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Api } from '../core/api';
import { problemText } from '../core/text';
import { Toasts } from '../core/toasts';
import type { FullComponent } from '../projects/project-details';
import { RemoveDialog } from '../projects/remove-dialog';
import { ComponentWorkflows } from '../setup/component-workflows';
import { Page } from '../shell/page';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';

@Component({
  imports: [ComponentWorkflows, LoadError, Page, RemoveDialog],
  template: `
    <nx-page
      [heading]="library.value() ? 'Ajustes de ' + library.value()?.name : 'Ajustes'"
      [back]="back()"
      form="open"
      [task]="true"
    >
      @if (library.value()) {
        <nx-component-workflows [id]="libraryId()" target="npm" />
        <button class="button ghost" type="button" (click)="asking.set(true)">
          Quitar librería
        </button>
      } @else if (library.failure()) {
        <nx-load-error [text]="failureText()" (retry)="library.load()" />
      } @else {
        <span class="skeleton heading" aria-busy="true"></span>
        <span class="skeleton control"></span>
      }
    </nx-page>
    @if (asking()) {
      <nx-remove-dialog
        [name]="library.value()?.name ?? ''"
        consequence="Se quita de Nexus con su historial. GitHub y npm siguen igual."
        [path]="path()"
        (removed)="leave()"
        (closed)="asking.set(false)"
      />
    }
  `,
})
export class LibrarySettings {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);
  readonly libraryId = input.required<string>();
  protected readonly asking = signal(false);
  protected readonly path = computed(() => `/components/${this.libraryId()}`);
  protected readonly library = createLoader(() => this.api.get<FullComponent>(this.path()));
  protected readonly failureText = computed(() => problemText(this.library.failure()));
  protected readonly back = computed(() => ({
    path: `/libraries/${this.libraryId()}`,
    label: this.library.value()?.name ?? 'Librería',
  }));

  protected leave() {
    this.toasts.show(`${this.library.value()?.name} quitada`);
    return this.router.navigateByUrl('/libraries');
  }
}
