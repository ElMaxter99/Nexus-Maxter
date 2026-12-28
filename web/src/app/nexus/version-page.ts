import { Component, computed, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { momentText, plural } from '../core/text';
import { Toasts } from '../core/toasts';
import { version as running } from '../core/version';
import { Page } from '../shell/page';
import { Icon } from '../ui/icon';
import { createLoader } from '../ui/loader';
import { ActivityBar } from './activity-bar';
import { ActivityWatch } from './activity-watch';
import { ConfirmVersion, type VersionChange } from './confirm-version';
import { HistoryCard } from './history-card';
import { changesOf, type NexusStatus, nexusProblem } from './nexus';
import { NexusSchedules } from './schedule-list';
import { VersionNotes } from './version-notes';

const outcomes: Record<string, (version: string) => string> = {
  updated: (version) => `Nexus actualizado a ${version}`,
  deployed: (version) => `${version} desplegada`,
  returned: (version) => `Nexus ha vuelto a ${version}`,
  created: (version) => `${version} creada`,
};

@Component({
  providers: [ActivityWatch],
  imports: [
    ActivityBar,
    ConfirmVersion,
    HistoryCard,
    Icon,
    NexusSchedules,
    Page,
    RouterLink,
    VersionNotes,
  ],
  template: `
    <nx-page heading="Nexus">
      @if (canSearch()) {
        <button action class="button wide-only" type="button" (click)="search()">
          <nx-icon name="reload" [size]="18" />
          Buscar versiones
        </button>
      }
      @if (searching()) {
        <div class="nexus-page" role="status" aria-label="Buscando versiones">
          <nx-activity-bar [hasChanges]="undefined" latest="" />
          <div class="card version-steps">
            @for (step of [1, 2, 3]; track step) {
              <div class="stack tight">
                <span class="skeleton text short"></span>
                <span class="skeleton heading"></span>
                <span class="skeleton text short"></span>
              </div>
            }
          </div>
          <span class="skeleton half-block"></span>
        </div>
      } @else if (obstacle(); as problem) {
        <div class="nexus-page narrow">
          @switch (problem) {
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
                <h2>Sin acceso a {{ status.value()?.repository }}</h2>
                <a
                  class="button primary"
                  [href]="status.value()?.accessUrl"
                  target="_blank"
                  rel="noopener"
                >
                  <nx-icon name="external" [size]="18" />
                  Dar acceso en GitHub
                </a>
              </div>
            }
            @default {
              <div class="card empty" role="alert">
                <span class="emblem bad"><nx-icon name="warning" [size]="32" /></span>
                <h2>
                  {{ status.failure() ? 'No se han podido buscar versiones' : 'GitHub no responde' }}
                </h2>
                <button class="button" type="button" (click)="search()">
                  <nx-icon name="reload" [size]="18" />
                  Reintentar
                </button>
              </div>
            }
          }
          <section class="card version-step">
            <h2>Instalada</h2>
            <strong class="version-number">{{ status.value()?.version ?? running }}</strong>
          </section>
        </div>
      } @else if (status.value(); as current) {
        <div class="nexus-page">
          <nx-activity-bar [hasChanges]="canCreate()" [latest]="latest()" />
          <ol class="card version-steps">
            @if (current.official) {
              <li class="version-step">
                <div class="lines">
                  <h2>Sin versión</h2>
                  @if (pending().length) {
                    <strong class="version-number">
                      {{ plural(pending().length, 'cambio', 'cambios') }}
                    </strong>
                    <span class="label-sub">
                      Desde {{ current.available?.version ?? current.version }}
                    </span>
                  } @else {
                    <span class="nothing">{{ current.unreleased ? 'Nada' : 'Todo' }}</span>
                  }
                </div>
                @if (canCreate()) {
                  <a class="button" [class.primary]="!current.available && isFree()" routerLink="/nexus/new">
                    <nx-icon name="tag" [size]="18" />
                    Crear versión
                  </a>
                }
              </li>
            }
            <li class="version-step">
              <div class="lines">
                <h2>{{ current.official ? 'Sin desplegar' : 'Nueva' }}</h2>
                @if (current.available; as next) {
                  <strong class="version-number">{{ next.version }}</strong>
                  <span class="label-sub">
                    {{ current.official ? 'Creada' : 'Publicada' }} {{ moment(next.publishedAt) }}
                  </span>
                } @else {
                  <span class="nothing">Nada</span>
                }
              </div>
              @if (current.available) {
                <button
                  class="button primary"
                  type="button"
                  [disabled]="isDeploying()"
                  (click)="askToInstall()"
                >
                  <nx-icon name="rocket" [size]="18" />
                  {{ current.official ? 'Desplegar' : 'Actualizar' }}
                </button>
              }
            </li>
            <li class="version-step">
              <div class="lines">
                <h2>Instalada</h2>
                <strong class="version-number">{{ current.version }}</strong>
                @if (current.installedAt; as installedAt) {
                  <span class="label-sub">Desde {{ moment(installedAt) }}</span>
                }
              </div>
              @if (current.previous; as before) {
                <button
                  class="button"
                  type="button"
                  [disabled]="isDeploying()"
                  [attr.aria-label]="'Volver a ' + before.version"
                  (click)="askToReturn()"
                >
                  <nx-icon name="retry" [size]="18" />
                  <span>Volver&ngsp;<span class="wide-only">a {{ before.version }}</span></span>
                </button>
              }
            </li>
          </ol>
          <div class="columns">
            @if (news(); as changes) {
              <section class="card version-card-wide">
                <div class="column-head">
                  <h2>{{ current.official ? 'Cambios' : 'Novedades' }}</h2>
                  <span class="muted">{{ changes.count }}</span>
                </div>
                <nx-version-notes [notes]="changes.notes" />
              </section>
            } @else {
              <nx-history-card />
            }
            <nx-nexus-schedules />
          </div>
          @if (news()) {
            <nx-history-card />
          }
          @if (canSearch()) {
            <button class="button wide phone-only" type="button" (click)="search()">
              <nx-icon name="reload" [size]="18" />
              Buscar versiones
            </button>
          }
        </div>
      }
    </nx-page>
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
  protected readonly moment = momentText;

  protected readonly searching = signal(true);
  protected readonly launching = signal(false);
  protected readonly asking = signal<VersionChange | undefined>(undefined);
  protected readonly status = createLoader(() => this.api.get<NexusStatus>('/admin/nexus'));
  private readonly watch = inject(ActivityWatch);
  protected readonly isDeploying = this.watch.isDeploying;
  protected readonly obstacle = computed(() =>
    this.status.failure() ? 'unavailable' : this.status.value()?.obstacle,
  );
  protected readonly pending = computed(() => changesOf(this.status.value()?.unreleased ?? null));
  protected readonly canCreate = computed(() => {
    const status = this.status.value();
    return !!status?.official && (this.pending().length > 0 || !status.unreleased);
  });
  protected readonly isFree = computed(() => {
    const { deployment, ci } = this.watch.activity() ?? {};
    return !deployment && (!ci || ci.status === 'passed');
  });
  protected readonly latest = computed(() => {
    const { available, version, official } = this.status.value() ?? {};
    return official && available ? `${available.version} creada` : `${version} desplegada`;
  });
  protected readonly news = computed(() => {
    const { official, unreleased, available } = this.status.value() ?? {};
    const notes = official ? unreleased : available?.notes;
    const count = changesOf(notes ?? null).length;
    return notes && count ? { notes, count } : undefined;
  });
  protected readonly canSearch = computed(() => {
    const status = this.status.value();
    return !this.searching() && !!status && !status.official && !this.obstacle();
  });

  constructor() {
    effect(() => {
      if (this.status.value() || this.status.failure()) untracked(() => this.searching.set(false));
    });
    let known: string | undefined;
    effect(() => {
      const commit = this.watch.commit();
      if (known && commit && commit !== known) untracked(() => void this.status.load());
      known = commit ?? known;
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
      const started = await this.confirmation.launch((identity) =>
        this.api.post<{ id: string }>('/admin/nexus/deployments', { version }, { identity }),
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
