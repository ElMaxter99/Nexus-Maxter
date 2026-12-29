import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, inject, input } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { plural, problemText, since } from '../core/text';
import type { Activity } from '../deploy/deployment';
import { poll } from '../deploy/poll';
import { CheckFailure } from '../projects/check-failure';
import { Commits } from '../projects/commits';
import { failedCheck } from '../projects/failed-checks';
import {
  type Commit,
  type Dependent,
  type FullComponent,
  lastCheck,
  stateBadge,
} from '../projects/project-details';
import { isStale, Refresher } from '../projects/refresher';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { NeedsConnection } from '../ui/needs-connection';
import { Note } from '../ui/note';
import { TargetIcon } from '../ui/target-icon';
import { libraryVersions } from './library-versions';
import { awaitsApproval } from './publication';

const FOLLOW_EVERY = 10_000;

@Component({
  imports: [
    NeedsConnection,
    Badge,
    CheckFailure,
    Commits,
    Icon,
    LoadError,
    NgTemplateOutlet,
    Note,
    Page,
    RouterLink,
    TargetIcon,
  ],
  template: `
    <nx-page [heading]="library.value()?.name ?? 'Librería'" [back]="back">
      @if (library.value()) {
        <ng-container action>
          <a nxNeedsConnection class="icon-button phone-only" routerLink="settings" aria-label="Ajustes">
            <nx-icon name="gear" [size]="22" />
          </a>
          @if (changesUrl(); as url) {
            <a nxNeedsConnection class="button wide-only" [href]="url" target="_blank" rel="noopener">
              <nx-icon name="external" [size]="18" />
              Ver cambios en GitHub
            </a>
          }
          <a nxNeedsConnection class="button wide-only" routerLink="settings">
            <nx-icon name="gear" [size]="18" />
            Ajustes
          </a>
          @if (publication(); as active) {
            <a nxNeedsConnection class="button primary wide-only" [routerLink]="['publications', active.id]">
              Ver publicación
              <nx-icon name="chevron" [size]="18" />
            </a>
          } @else if (publishable()) {
            <a nxNeedsConnection class="button primary wide-only" routerLink="publish">
              <nx-icon name="rocket" [size]="18" />
              Publicar {{ versions().repository }}
            </a>
          }
        </ng-container>
      }
      @if (library.value(); as current) {
        @if (failing(); as check) {
          <nx-check-failure
            [check]="check"
            [repository]="current.repository"
            [since]="lastData()"
            [busy]="checking()"
            (retry)="refresh()"
          />
        } @else if (publication(); as active) {
          @if (awaitsApproval(active)) {
            <nx-note kind="wait">{{ active.version }} espera tu aprobación en npm</nx-note>
          } @else {
            <nx-note kind="run">{{ active.version }} se está publicando</nx-note>
          }
        } @else if (unpublished()) {
          <nx-note kind="wait" icon="warning">El repositorio va por delante de npm</nx-note>
        }
        <div class="columns">
        <div class="column">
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
              <nx-badge [kind]="badge().kind" [icon]="badge().icon">{{ badge().label }}</nx-badge>
            }
          </div>
        </div>
        @if (dependents.value()?.length) {
          <section class="column wide-only">
            <ng-container [ngTemplateOutlet]="users" />
          </section>
        }
        </div>
        @if (pending.value()?.length) {
          <section class="column">
            <h2>{{ pendingText() }}</h2>
            <nx-commits [commits]="pending.value() ?? []" />
          </section>
        }
        @if (dependents.value()?.length) {
          <section class="column phone-only">
            <ng-container [ngTemplateOutlet]="users" />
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
      @if (publication() || publishable() || changesUrl()) {
        <ng-container foot>
          @if (changesUrl(); as url) {
            @if (publication() || publishable()) {
              <a nxNeedsConnection
                class="button phone-only"
                aria-label="Ver cambios en GitHub"
                [href]="url"
                target="_blank"
                rel="noopener"
              >
                <nx-icon name="external" [size]="18" />
              </a>
            } @else {
              <a nxNeedsConnection class="button wide phone-only" [href]="url" target="_blank" rel="noopener">
                <nx-icon name="external" [size]="18" />
                Ver cambios en GitHub
              </a>
            }
          }
          @if (publication(); as active) {
            <a nxNeedsConnection class="button primary phone-only" [routerLink]="['publications', active.id]">
              Ver publicación
              <nx-icon name="chevron" [size]="18" />
            </a>
          } @else if (publishable()) {
            <a nxNeedsConnection class="button primary phone-only" routerLink="publish">
              <nx-icon name="rocket" [size]="18" />
              Publicar {{ versions().repository }}
            </a>
          }
        </ng-container>
      }
    </nx-page>
    <ng-template #users>
      <h2>Quién la usa</h2>
      <ul class="list">
        @for (dependent of dependents.value(); track dependent.id) {
          <li>
            <a class="row" [routerLink]="['/components', dependent.id]">
              <nx-target-icon [target]="dependent.target" [small]="true" />
              <span class="lines">
                <span class="label-main">{{ dependent.name }}</span>
                <span class="label-sub">
                  {{ dependent.range ?? 'Mediante ' + dependent.through }}
                </span>
              </span>
            </a>
          </li>
        }
      </ul>
    </ng-template>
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
  protected readonly dependents = createLoader(() =>
    this.api.get<Dependent[]>(`${this.path()}/dependents`),
  );
  private readonly activity = createLoader(async () => {
    const activity = await this.api.get<Activity>(`${this.path()}/operations`);
    if (this.publication() && !activity.operations.some(isRunning)) void this.library.load();
    return activity;
  });
  protected readonly publication = computed(() =>
    this.activity.value()?.operations.find(isRunning),
  );
  protected readonly awaitsApproval = awaitsApproval;
  private readonly watch = poll(
    () => this.activity.load(),
    () => (this.publication() ? FOLLOW_EVERY : null),
  );
  protected readonly publishable = computed(() =>
    ['readyToPublish', 'neverPublished'].includes(this.library.value()?.state.kind ?? ''),
  );
  protected readonly failureText = computed(() => problemText(this.library.failure()));
  protected readonly checking = computed(() => this.refresher.pending().size > 0);
  protected readonly failing = computed(() => {
    const library = this.library.value();
    return library && failedCheck(library);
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
    this.library.value()?.state.kind === 'neverPublished'
      ? 'Cambios'
      : plural(this.pending.value()?.length ?? 0, 'cambio sin publicar', 'cambios sin publicar'),
  );
  protected readonly changesUrl = computed(() => {
    const repository = this.library.value()?.repository;
    return repository && this.unpublished()
      ? `https://github.com/${repository}/commits`
      : undefined;
  });

  constructor() {
    effect(() => {
      if (this.publication()) this.watch();
    });
  }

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

const isRunning = ({ status }: Activity['operations'][number]) => status === 'running';
