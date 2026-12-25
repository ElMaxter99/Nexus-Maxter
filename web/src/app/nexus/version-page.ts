import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { displayName, plural, relativeDay, relativeTime } from '../core/text';
import { Toasts } from '../core/toasts';
import { version as running } from '../core/version';
import { Dot } from '../deploy/dot';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { createLoader } from '../ui/loader';
import { ConfirmVersion, databaseText, type VersionChange } from './confirm-version';
import { changesOf, type NexusStatus, nexusProblem } from './nexus';
import { VersionNotes } from './version-notes';

const outcomes: Record<string, (version: string) => string> = {
  updated: (version) => `Nexus actualizado a ${version}`,
  deployed: (version) => `${version} desplegada`,
  returned: (version) => `Nexus ha vuelto a ${version}`,
  created: (version) => `${version} creada`,
};

@Component({
  imports: [Badge, ConfirmVersion, Dot, Icon, NgTemplateOutlet, Page, RouterLink, VersionNotes],
  template: `
    <nx-page heading="Versión de Nexus" [back]="{ path: '/account', label: 'Cuenta' }">
      <div class="nexus-version">
        @if (searching()) {
          <div class="column">
            <div class="card version-card-wide" role="status" aria-label="Buscando versiones">
              <span class="skeleton heading"></span>
              <span class="skeleton text"></span>
              <span class="skeleton text short"></span>
              <span class="skeleton text"></span>
              <span class="skeleton control"></span>
            </div>
          </div>
        } @else {
          @let current = status.value();
          <div class="column">
            @switch (obstacle()) {
              @case ('integration') {
                <div class="card empty">
                  <span class="emblem accent"><nx-icon name="git" [size]="32" /></span>
                  <h2>Falta la GitHub App</h2>
                  <a class="button primary" routerLink="/integrations/github">Configurar GitHub</a>
                </div>
              }
              @case ('access') {
                <div class="card empty">
                  <span class="emblem accent"><nx-icon name="git" [size]="32" /></span>
                  <h2>Sin acceso a {{ current?.repository }}</h2>
                  <a class="button primary" [href]="current?.accessUrl" target="_blank" rel="noopener">
                    <nx-icon name="external" [size]="18" />
                    Dar acceso en GitHub
                  </a>
                </div>
              }
              @case ('unavailable') {
                <div class="card empty" role="alert">
                  <span class="emblem bad"><nx-icon name="warning" [size]="32" /></span>
                  <h2>No se han podido buscar versiones</h2>
                  <button class="button" type="button" (click)="search()">
                    <nx-icon name="reload" [size]="18" />
                    Reintentar
                  </button>
                </div>
              }
              @default {
                @if (nothingNew()) {
                  <ng-container [ngTemplateOutlet]="installed" />
                }
                @if (current?.available; as next) {
                  <section class="card version-card-wide">
                    @if (current!.official) {
                      <h2>Sin desplegar</h2>
                      <div class="version-line">
                        <div class="lines">
                          <strong class="made-version">{{ next.version }}</strong>
                          <span class="label-sub">Creada {{ time(next.publishedAt) }}</span>
                        </div>
                        <button class="button primary" type="button" (click)="askToInstall()">
                          <nx-icon name="rocket" [size]="18" />
                          Desplegar
                        </button>
                      </div>
                    } @else {
                      <div>
                        <div class="version-line">
                          <h2 class="version-number">{{ next.version }}</h2>
                          <nx-badge kind="new">Nueva</nx-badge>
                        </div>
                        <span class="muted">Publicada {{ day(next.publishedAt) }}</span>
                      </div>
                      <nx-version-notes [notes]="next.notes" />
                    }
                    <dl class="data" [class.divided]="!current!.official">
                      <div>
                        <dt>Base de datos</dt>
                        <dd>{{ databaseText(next.migrations) }}</dd>
                      </div>
                      <div>
                        <dt>Vuelta atrás</dt>
                        <dd [class.danger-text]="!next.reversible">
                          {{ next.reversible ? 'Disponible' : 'No disponible' }}
                        </dd>
                      </div>
                    </dl>
                    @if (!current!.official) {
                      <button class="button primary main-action" type="button" (click)="askToInstall()">
                        <nx-icon name="rocket" [size]="18" />
                        Actualizar
                      </button>
                    }
                  </section>
                }
                @if (current?.official) {
                  <section class="card version-card-wide">
                    <div class="version-line">
                      <h2 class="lines">Sin versión</h2>
                      @if (pending().length) {
                        <span class="badge plain">
                          {{ plural(pending().length, 'cambio', 'cambios') }}
                        </span>
                      }
                    </div>
                    @if (pending().length || !current!.unreleased) {
                      <nx-version-notes [notes]="current!.unreleased" />
                      <a class="button primary main-action" routerLink="/account/version/new">
                        <nx-icon name="tag" [size]="18" />
                        Crear versión
                      </a>
                    } @else {
                      <ul class="checks">
                        <li>
                          <nx-dot status="passed" />
                          <span class="lines">
                            Todo está en {{ current!.available?.version ?? current!.version }}
                          </span>
                        </li>
                      </ul>
                      <button class="button main-action" type="button" disabled>
                        <nx-icon name="tag" [size]="18" />
                        Crear versión
                      </button>
                    }
                  </section>
                }
              }
            }
          </div>
        }
        <div class="column">
          @if (!nothingNew()) {
            <ng-container [ngTemplateOutlet]="installed" />
          }
          @if (previous(); as before) {
            <section class="card version-card-wide">
              <h2>Anterior</h2>
              <div class="version-line">
                <div class="lines">
                  <strong class="label-main">{{ before.version }}</strong>
                  <span class="label-sub">{{ sentence(day(before.installedAt)) }}</span>
                </div>
                <button class="button" type="button" (click)="askToReturn()">
                  <nx-icon name="retry" [size]="18" />
                  Volver
                </button>
              </div>
            </section>
          }
        </div>
      </div>
    </nx-page>
    <ng-template #installed>
          <section class="card version-card-wide">
            <h2>Instalada</h2>
            <div class="version-line">
              <strong class="version-number">{{ status.value()?.version ?? running }}</strong>
              @if (!searching() && installedBadge(); as text) {
                <nx-badge kind="ok">{{ text }}</nx-badge>
              }
            </div>
            @if (status.value()?.repository; as repository) {
              <dl class="data">
                @if (status.value()?.installedAt; as moment) {
                  <div>
                    <dt>Desde</dt>
                    <dd>{{ sentence(time(moment)) }}</dd>
                  </div>
                }
                <div>
                  <dt>Repositorio</dt>
                  <dd>{{ repository }}</dd>
                </div>
              </dl>
            }
            @if (canSearch()) {
              <button class="button wide" type="button" [disabled]="searching()" (click)="search()">
                <nx-icon name="reload" [size]="18" />
                Buscar versiones
              </button>
            }
          </section>
    </ng-template>
    @if (asking(); as change) {
      <nx-confirm-version
        [from]="status.value()!.version"
        [change]="change"
        [busy]="launching()"
        (confirmed)="launch(change)"
        (closed)="asking.set(undefined)"
      />
    }
  `,
})
export class VersionPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly toasts = inject(Toasts);
  private readonly confirmation = inject(Confirmation);

  protected readonly running = running;
  protected readonly plural = plural;
  protected readonly time = relativeTime;
  protected readonly day = relativeDay;
  protected readonly sentence = displayName;
  protected readonly databaseText = databaseText;

  protected readonly searching = signal(true);
  protected readonly launching = signal(false);
  protected readonly asking = signal<VersionChange | undefined>(undefined);
  protected readonly status = createLoader(async () => {
    const status = await this.api.get<NexusStatus>('/admin/nexus');
    if (status.running) await this.follow(status.running);
    return status;
  });
  protected readonly obstacle = computed(() =>
    this.status.failure() ? 'unavailable' : this.status.value()?.obstacle,
  );
  protected readonly pending = computed(() => changesOf(this.status.value()?.unreleased ?? null));
  protected readonly previous = computed(() => {
    const { available = null, previous = null } = this.status.value() ?? {};
    return this.searching() || available ? null : previous;
  });
  protected readonly installedBadge = computed(() => {
    const status = this.status.value();
    if (!status || this.obstacle() || (!status.official && status.available)) return undefined;
    if (status.official) return status.definitive ? 'Para todos' : undefined;
    return 'Al día';
  });
  protected readonly canSearch = computed(() => {
    const status = this.status.value();
    return !!status && !status.official && !this.obstacle();
  });
  protected readonly nothingNew = computed(() => {
    const status = this.status.value();
    return (
      !this.searching() && !!status && !status.official && !this.obstacle() && !status.available
    );
  });

  constructor() {
    effect(() => {
      if (this.status.value() || this.status.failure()) untracked(() => this.searching.set(false));
    });
    const returning = () => {
      if (!document.hidden && this.obstacle() === 'access') void this.search();
    };
    document.addEventListener('visibilitychange', returning);
    inject(DestroyRef).onDestroy(() => document.removeEventListener('visibilitychange', returning));
    const { done, version, confirm } = this.route.snapshot.queryParams;
    if (done || confirm) void this.router.navigate([], { queryParams: {}, replaceUrl: true });
    if (/^v[\d.]+$/.test(version ?? '')) {
      const text = outcomes[done]?.(version);
      if (text) this.toasts.show(text);
    }
    if (confirm) {
      const opening = effect(() => {
        if (!this.status.value()) return;
        opening.destroy();
        untracked(() => this.askToInstall());
      });
    }
  }

  protected async search() {
    this.searching.set(true);
    await this.status.load();
    this.searching.set(false);
  }

  protected askToInstall() {
    const { available, official } = this.status.value() ?? {};
    if (available) {
      this.asking.set({ ...available, action: official ? 'Desplegar' : 'Actualizar' });
    }
  }

  protected askToReturn() {
    const { previous } = this.status.value() ?? {};
    if (!previous) return;
    const { version, notes } = previous;
    this.asking.set({ action: 'Volver', version, migrations: 0, reversible: true, removed: notes });
  }

  protected async launch({ version }: VersionChange) {
    if (this.launching()) return;
    this.launching.set(true);
    try {
      const started = await this.confirmation.guard(() =>
        this.api.post<{ id: string }>('/admin/nexus/deployments', { version }),
      );
      if (started !== cancelled) await this.follow(started.id);
    } catch (error) {
      this.asking.set(undefined);
      this.toasts.show(nexusProblem(error), 'bad');
    } finally {
      this.launching.set(false);
    }
  }

  private follow(id: string) {
    return this.router.navigate(['/account/version/deployments', id], { replaceUrl: true });
  }
}
