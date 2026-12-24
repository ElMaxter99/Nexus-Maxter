import { Component, computed, inject, input } from '@angular/core';
import { Router } from '@angular/router';
import { Api } from '../core/api';
import { plural, problemText, since } from '../core/text';
import { CheckFailures } from '../projects/check-failures';
import { Commits } from '../projects/commits';
import {
  type Commit,
  type FullComponent,
  hasFailedCheck,
  lastCheck,
  stateBadge,
} from '../projects/project-details';
import { isStale, Refresher } from '../projects/refresher';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { libraryVersions } from './library-versions';

@Component({
  imports: [Badge, CheckFailures, Commits, Icon, LoadError, Note, Page],
  template: `
    <nx-page [heading]="library.value()?.name ?? 'Librería'" [back]="back">
      @if (changesUrl(); as url) {
        <a action class="button wide-only" [href]="url" target="_blank" rel="noopener">
          <nx-icon name="external" [size]="18" />
          Ver cambios en GitHub
        </a>
      }
      @if (library.value(); as current) {
        @if (failedCheck()) {
          <nx-check-failures
            [targets]="['npm']"
            [since]="lastData()"
            [busy]="checking()"
            (retry)="refresh()"
          />
        } @else if (unpublished()) {
          <nx-note kind="wait" icon="warning">El repositorio va por delante de npm</nx-note>
        }
        <div class="columns">
        <div class="card">
          <div class="identity-row">
            <dl class="facts lines">
              <div>
                <dt>npm</dt>
                <dd>{{ versions().published }}</dd>
              </div>
              <div>
                <dt>Repositorio</dt>
                <dd>{{ versions().repository }}</dd>
              </div>
            </dl>
            @if (checking() && !checkedAt()) {
              <span class="skeleton pill"></span>
            } @else if (!unpublished()) {
              <nx-badge [kind]="badge().kind">{{ badge().label }}</nx-badge>
            }
          </div>
        </div>
        @if (pending.value()?.length) {
          <section class="column">
            <h2>{{ pendingText() }}</h2>
            <nx-commits [commits]="pending.value() ?? []" />
          </section>
        }
        </div>
      } @else if (library.failure()) {
        <nx-load-error [text]="failureText()" (retry)="library.load()" />
      } @else {
        <span class="skeleton half-block" aria-busy="true"></span>
        <span class="skeleton heading"></span>
        <span class="skeleton half-block"></span>
      }
      @if (changesUrl(); as url) {
        <ng-container foot>
          <a class="button wide phone-only" [href]="url" target="_blank" rel="noopener">
            <nx-icon name="external" [size]="18" />
            Ver cambios en GitHub
          </a>
        </ng-container>
      }
    </nx-page>
  `,
})
export class Library {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly refresher = new Refresher();
  readonly libraryId = input.required<string>();
  protected readonly back = { path: '/libraries', label: 'Librerías' };
  protected readonly library = createLoader(async () => {
    const library = await this.api.get<FullComponent>(this.path());
    if (library.target !== 'npm') {
      await this.router.navigateByUrl(this.path(), { replaceUrl: true });
      return undefined;
    }
    if (isStale(library)) void this.refresh();
    return library;
  });
  protected readonly pending = createLoader(() => this.api.get<Commit[]>(`${this.path()}/pending`));
  protected readonly failureText = computed(() => problemText(this.library.failure()));
  protected readonly checking = computed(() => this.refresher.pending().size > 0);
  protected readonly failedCheck = computed(() => {
    const library = this.library.value();
    return !!library && hasFailedCheck(library);
  });
  protected readonly checkedAt = computed(() => {
    const library = this.library.value();
    return library ? lastCheck(library) : null;
  });
  protected readonly lastData = computed(() => {
    const checkedAt = this.checkedAt();
    return checkedAt ? since(checkedAt) : '';
  });
  protected readonly versions = computed(() =>
    libraryVersions(this.library.value() ?? { environments: [] }),
  );
  protected readonly badge = computed(() =>
    stateBadge(this.library.value()?.state ?? { kind: 'unknown' }),
  );
  protected readonly unpublished = computed(() => this.badge().label === 'Por publicar');
  protected readonly pendingText = computed(() =>
    plural(this.pending.value()?.length ?? 0, 'cambio sin publicar', 'cambios sin publicar'),
  );
  protected readonly changesUrl = computed(() => {
    const repository = this.library.value()?.repository;
    return repository && this.unpublished()
      ? `https://github.com/${repository}/commits`
      : undefined;
  });

  protected refresh() {
    return this.refresher.refresh([this.libraryId()], (library) => {
      this.library.set(library);
      void this.pending.load();
    });
  }

  private path() {
    return `/components/${this.libraryId()}`;
  }
}
