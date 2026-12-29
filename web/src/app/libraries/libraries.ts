import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { plural, problemText } from '../core/text';
import { CheckFailures } from '../projects/check-failures';
import { failedChecks } from '../projects/failed-checks';
import { type ComponentDetails, stateBadge } from '../projects/project-details';
import { isStale, Refresher } from '../projects/refresher';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { Segments } from '../ui/segments';
import { TargetIcon } from '../ui/target-icon';
import { libraryVersions } from './library-versions';
import { type LastPublication, publicationBadge } from './publication';

type LibraryDetails = ComponentDetails & { publication: LastPublication | null };

const filters = [
  { value: 'all', label: 'Todas' },
  { value: 'unpublished', label: 'Por publicar' },
] as const;

@Component({
  imports: [Badge, CheckFailures, Icon, LoadError, Note, Page, RouterLink, Segments, TargetIcon],
  template: `
    <nx-page heading="Librerías">
      @if (libraries.value()) {
        @if (rows().length) {
          @if (failing().length) {
            <nx-check-failures
              [checks]="failing()"
              [busy]="checking()"
              (retry)="refresh($event)"
            />
          } @else if (ahead().length) {
            <nx-note kind="wait" icon="warning">{{ aheadText() }}</nx-note>
          }
          <nx-segments class="narrow" label="Mostrar" [options]="filters" [(value)]="filter" />
          @if (visible().length) {
            <div class="has-table">
              <ul class="list">
                @for (library of visible(); track library.id) {
                  <li>
                    <a class="row" [routerLink]="[library.id]">
                      <nx-target-icon target="npm" [small]="true" />
                      <span class="lines">
                        <span class="label-main">{{ library.name }}</span>
                        @if (library.isNew) {
                          <span class="label-sub">Repositorio {{ library.repository }}</span>
                        } @else {
                        <span class="label-sub mono">
                          {{ library.published }}
                          @if (library.published !== library.repository) {
                            › <strong>{{ library.repository }}</strong>
                          }
                        </span>
                        }
                      </span>
                      @if (library.waiting) {
                        <span class="skeleton pill"></span>
                      } @else {
                        <nx-badge [kind]="library.badge.kind" [icon]="library.badge.icon">{{ library.badge.label }}</nx-badge>
                      }
                    </a>
                  </li>
                }
              </ul>
              <table class="table">
                <thead>
                  <tr>
                    <th scope="col">Librería</th>
                    <th class="col-version" scope="col">npm</th>
                    <th class="col-version" scope="col">Repositorio</th>
                    <th class="col-state" scope="col">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  @for (library of visible(); track library.id) {
                    <tr>
                      <th scope="row">
                        <a class="identity-row" [routerLink]="[library.id]">
                          <nx-target-icon target="npm" [small]="true" />
                          {{ library.name }}
                        </a>
                      </th>
                      <td class="mono">{{ library.published }}</td>
                      <td class="mono">{{ library.repository }}</td>
                      <td>
                        @if (library.waiting) {
                          <span class="skeleton pill"></span>
                        } @else {
                          <nx-badge [kind]="library.badge.kind" [icon]="library.badge.icon">{{ library.badge.label }}</nx-badge>
                        }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          } @else {
            <div class="empty">
              <span class="emblem ok"><nx-icon name="check" [size]="32" /></span>
              <h2>Todo al día en npm</h2>
            </div>
          }
        } @else {
          <div class="empty">
            <span class="emblem accent"><nx-icon name="books" [size]="32" /></span>
            <h2>Sin librerías</h2>
            <a class="button primary" routerLink="/projects">
              <nx-icon name="package" [size]="18" />
              Ir a proyectos
            </a>
          </div>
        }
      } @else if (libraries.failure()) {
        <nx-load-error [text]="failureText()" (retry)="libraries.load()" />
      } @else {
        <span class="skeleton control narrow"></span>
        <ul class="list" aria-busy="true">
          @for (row of [1, 2, 3, 4]; track row) {
            <li class="row">
              <span class="skeleton tile"></span>
              <span class="lines stack tight">
                <span class="skeleton text"></span>
                <span class="skeleton text short"></span>
              </span>
              <span class="skeleton pill"></span>
            </li>
          }
        </ul>
      }
    </nx-page>
  `,
})
export class Libraries {
  private readonly api = inject(Api);
  private readonly refresher = new Refresher();
  protected readonly filters = filters;
  protected readonly filter = signal<(typeof filters)[number]['value']>('all');
  protected readonly libraries = createLoader(async () => {
    const libraries = await this.api.get<LibraryDetails[]>('/libraries');
    void this.refresh(libraries.filter((library) => isStale(library)).map(({ id }) => id));
    return libraries;
  });
  protected readonly failureText = computed(() => problemText(this.libraries.failure()));
  protected readonly checking = computed(() => this.refresher.pending().size > 0);
  protected readonly failing = computed(() => failedChecks(this.libraries.value() ?? []));
  protected readonly rows = computed(() =>
    (this.libraries.value() ?? []).map((library) => {
      const { published, repository } = libraryVersions(library);
      const pending = stateBadge(library.state);
      const isNew = library.state.kind === 'neverPublished';
      const unpublished = isNew || pending.label === 'Por publicar';
      return {
        id: library.id,
        name: library.name,
        published,
        repository,
        badge: (unpublished && publicationBadge(library.publication, repository)) || pending,
        unpublished,
        isNew,
        waiting:
          this.refresher.pending().has(library.id) &&
          library.environments.every(({ checkedAt }) => !checkedAt),
      };
    }),
  );
  protected readonly unpublished = computed(() =>
    this.rows().filter(({ unpublished }) => unpublished),
  );
  protected readonly ahead = computed(() => this.unpublished().filter(({ isNew }) => !isNew));
  protected readonly visible = computed(() =>
    this.filter() === 'all'
      ? [...this.unpublished(), ...this.rows().filter(({ unpublished }) => !unpublished)]
      : this.unpublished(),
  );
  protected readonly aheadText = computed(
    () => `${plural(this.ahead().length, 'librería', 'librerías')} por delante de npm`,
  );

  protected refresh(ids: string[]) {
    return this.refresher.refresh(ids, (updated) => {
      const libraries = this.libraries.value() ?? [];
      this.libraries.set(
        libraries.map((library) =>
          library.id === updated.id ? { ...library, ...updated } : library,
        ),
      );
    });
  }
}
