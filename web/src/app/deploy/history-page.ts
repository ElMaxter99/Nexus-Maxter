import {
  afterRenderEffect,
  Component,
  computed,
  DestroyRef,
  type ElementRef,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Api, ApiProblem } from '../core/api';
import { Connection } from '../core/connection';
import { SessionStore } from '../core/session';
import { displayName, relativeTime } from '../core/text';
import { RunningOperation } from '../projects/running-operation';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { NeedsConnection } from '../ui/needs-connection';
import { Segments } from '../ui/segments';
import type { Activity, ComponentDetails, EnvironmentName, Version } from './deployment';
import { fold, Highlight } from './highlight';
import { type Release, ReleaseSheet } from './release-sheet';
import { environmentLabel, versionName } from './wording';

type HistoryPart = {
  versions: Version[];
  next: number | null;
  incomplete: boolean;
  failure: string | null;
};

const TYPING_PAUSE = 300;
const SHOWN_NOTES = 2;

@Component({
  imports: [
    NeedsConnection,
    Badge,
    Field,
    Highlight,
    Icon,
    LoadError,
    Page,
    ReleaseSheet,
    RouterLink,
    RunningOperation,
    Segments,
  ],
  template: `
    <nx-page heading="Historial" [back]="back()">
      @if (component.failure() && !component.value()) {
        <nx-load-error (retry)="component.load()" />
      } @else {
        <div class="filters">
          @if (environments().length > 1) {
            <nx-segments
              label="Entorno"
              [options]="environments()"
              [value]="name()"
              (valueChange)="choose($event)"
            />
          }
          <nx-field label="Buscar" placeholder="Función o versión" [(value)]="search" />
        </div>
        @if (running(); as operation) {
          <nx-running-operation
            [operation]="operation"
            [target]="component.value()?.target ?? 'server'"
            (finished)="returned()"
          />
        }
        @if (failed()) {
          <nx-load-error (retry)="reload()" />
        } @else if (versions()?.length === 0 && asked()) {
          <div class="empty">
            <span class="emblem accent"><nx-icon name="search" [size]="32" /></span>
            <h2>Sin resultados</h2>
            <button class="button" type="button" (click)="clear()">Borrar búsqueda</button>
          </div>
        } @else if (versions()?.length === 0) {
          <div class="empty">
            <span class="emblem accent"><nx-icon name="retry" [size]="32" /></span>
            <h2>Sin despliegues en {{ name().toUpperCase() }}</h2>
            <a nxNeedsConnection
              class="button primary"
              [routerLink]="['/components', id(), 'deploy']"
              [queryParams]="{ environment: name() }"
            >
              <nx-icon name="rocket" [size]="18" />
              Desplegar
            </a>
          </div>
        } @else {
          <div class="has-table" [attr.aria-busy]="!versions()">
            <ul class="versions phone-only">
              @for (row of rows(); track row.version.externalId) {
                <li>
                  <a class="card version-card" [routerLink]="row.link">
                    <span class="identity-row">
                      <span class="lines">
                        <span class="version-name mono">{{ row.name }}</span>
                        <span class="label-sub">{{ row.when }}</span>
                      </span>
                      @if (row.version.active) {
                        <nx-badge kind="ok">Activa</nx-badge>
                      } @else if (row.version.retired) {
                        <nx-badge kind="off" icon="minus">Retirada</nx-badge>
                      }
                      <nx-icon class="muted" name="chevron" [size]="18" />
                    </span>
                    @if (row.version.automatic) {
                      <span><nx-badge kind="off" icon="clock">Automática</nx-badge></span>
                    }
                    @for (note of row.notes; track $index) {
                      <span><nx-highlight [text]="note" [search]="asked()" /></span>
                    }
                    @if (row.pending) {
                      <span class="skeleton text"></span>
                    }
                    @if (row.more) {
                      <span class="label-sub">{{ row.more }} más</span>
                    }
                  </a>
                </li>
              } @empty {
                @for (card of [1, 2, 3, 4]; track card) {
                  <li class="card">
                    <span class="skeleton heading"></span>
                    <span class="skeleton text short"></span>
                    <span class="skeleton text"></span>
                  </li>
                }
              }
            </ul>
            <table class="table history">
              <thead>
                <tr>
                  <th scope="col" class="col-version">Versión</th>
                  <th scope="col">Novedades</th>
                  <th scope="col" class="col-when">Cuándo</th>
                  <th scope="col" class="col-active">Estado</th>
                  <th scope="col" class="col-action">Acción</th>
                </tr>
              </thead>
              <tbody>
                @for (row of rows(); track row.version.externalId) {
                  <tr>
                    <th scope="row">
                      <a class="mono" [routerLink]="row.link">{{ row.name }}</a>
                    </th>
                    <td>
                      @for (note of row.notes; track $index) {
                        <div><nx-highlight [text]="note" [search]="asked()" /></div>
                      }
                      @if (row.pending) {
                        <span class="skeleton text"></span>
                      }
                      @if (row.more) {
                        <span class="label-sub">{{ row.more }} más</span>
                      }
                    </td>
                    <td class="muted">{{ row.when }}</td>
                    <td>
                      <span class="badges">
                        @if (row.version.active) {
                          <nx-badge kind="ok">Activa</nx-badge>
                        } @else if (row.version.retired) {
                          <nx-badge kind="off" icon="minus">Retirada</nx-badge>
                        }
                        @if (row.version.automatic) {
                          <nx-badge kind="off" icon="clock">Automática</nx-badge>
                        }
                      </span>
                    </td>
                    <td>
                      @if (row.returns && !running()) {
                        <button nxNeedsConnection class="button" type="button" (click)="goBack(row)">
                          <nx-icon name="retry" [size]="18" />
                          Volver a esta versión
                        </button>
                      }
                    </td>
                  </tr>
                } @empty {
                  @for (row of [1, 2, 3, 4]; track row) {
                    <tr>
                      @for (cell of [1, 2, 3, 4, 5]; track cell) {
                        <td><span class="skeleton text"></span></td>
                      }
                    </tr>
                  }
                }
              </tbody>
            </table>
            @if (versions() && next() !== null) {
              <div #end class="more" aria-hidden="true"><span class="skeleton text"></span></div>
            }
          </div>
        }
      }
    </nx-page>
    @if (release(); as chosen) {
      <nx-release-sheet
        [component]="component.value()!"
        [release]="chosen"
        (closed)="leave($event)"
        (finished)="returned()"
      />
    }
  `,
})
export class HistoryPage {
  private readonly api = inject(Api);
  private readonly session = inject(SessionStore);
  private readonly router = inject(Router);
  private readonly connection = inject(Connection);

  readonly id = input.required<string>();
  readonly environment = input<string>();

  protected readonly component = createLoader(() =>
    this.api.get<ComponentDetails>(`/components/${this.id()}`),
  );
  protected readonly back = computed(() => ({
    path: `/components/${this.id()}`,
    label: this.component.value()?.name ?? 'Componente',
  }));
  protected readonly environments = computed(() =>
    (this.component.value()?.environments ?? []).map(({ name }) => ({
      value: name,
      label: environmentLabel(name),
    })),
  );
  protected readonly name = computed<EnvironmentName>(() => {
    const names = this.component.value()?.environments.map(({ name }) => name);
    const asked = this.environment() === 'pre' ? 'pre' : 'pro';
    return !names || names.includes(asked) ? asked : (names[0] ?? asked);
  });
  protected readonly search = signal('');
  protected readonly asked = signal('');
  protected readonly versions = signal<Version[] | undefined>(undefined);
  protected readonly failed = signal(false);
  protected readonly gathering = signal(false);
  protected readonly next = signal<number | null>(null);
  protected readonly release = signal<Release | undefined>(undefined);
  private readonly activity = createLoader(() =>
    this.api.get<Activity>(`/components/${this.id()}/operations`),
  );
  protected readonly running = computed(() =>
    this.activity
      .value()
      ?.operations.find(
        ({ status, environment }) => status === 'running' && environment === this.name(),
      ),
  );
  private readonly end = viewChild<ElementRef<HTMLElement>>('end');
  private typing?: ReturnType<typeof setTimeout>;
  private request = 0;

  protected readonly rows = computed(() =>
    (this.versions() ?? []).map((version) => {
      const { notes } = version;
      const main = notes ? [...notes.features, ...notes.fixes] : [];
      const all = (main.length > 0 ? main : (notes?.others ?? [])).map(({ title }) => title);
      const wanted = this.asked();
      const ordered = wanted
        ? [...all].sort(
            (one, other) => Number(matches(other, wanted)) - Number(matches(one, wanted)),
          )
        : all;
      return {
        version,
        name: versionName(version, this.component.value()?.target),
        when: displayName(relativeTime(version.createdAt)),
        notes: ordered.slice(0, SHOWN_NOTES),
        more: Math.max(0, ordered.length - SHOWN_NOTES),
        pending: !notes && this.gathering(),
        link: ['/components', this.id(), 'history', this.name(), version.number],
        returns: version.returnMethod === 'instant' || version.returnMethod === 'workflow',
      };
    }),
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => this.request++);
    effect(() => {
      const component = this.component.value();
      this.name();
      this.asked();
      if (component) untracked(() => void this.reload());
    });
    effect((onCleanup) => {
      const search = this.search().trim();
      this.typing = setTimeout(() => this.asked.set(search), TYPING_PAUSE);
      onCleanup(() => clearTimeout(this.typing));
    });
    afterRenderEffect((onCleanup) => {
      const end = this.end()?.nativeElement;
      if (!end) return;
      const observer = new IntersectionObserver(([entry]) => {
        if (entry?.isIntersecting) void this.loadMore();
      });
      observer.observe(end);
      onCleanup(() => observer.disconnect());
    });
  }

  protected choose(name: EnvironmentName) {
    void this.router.navigate([], { queryParams: { environment: name }, replaceUrl: true });
  }

  protected clear() {
    this.search.set('');
    this.asked.set('');
  }

  protected goBack({ version, name }: { version: Version; name: string }) {
    this.release.set({
      name,
      purpose: 'return',
      request: { environment: this.name(), returnTo: version.externalId },
    });
  }

  /** What was launched may have ended before anything could show it running. */
  protected async leave(operationId: string | undefined) {
    this.release.set(undefined);
    await this.activity.load();
    if (operationId && !this.running()) void this.component.load();
  }

  protected returned() {
    this.release.set(undefined);
    void this.activity.load();
    void this.component.load();
  }

  protected async reload() {
    const request = ++this.request;
    this.versions.set(undefined);
    this.failed.set(false);
    try {
      await this.gather(request, null, []);
    } catch (error) {
      await this.fail(request, error);
    }
  }

  private async loadMore() {
    const before = this.next();
    if (before === null || this.gathering()) return;
    const request = this.request;
    try {
      await this.gather(request, before, this.versions() ?? []);
    } catch (error) {
      this.next.set(null);
      if (error instanceof ApiProblem && error.code === 'signedOut') await this.session.forget();
    }
  }

  /** The API reads a few release notes each time, so it is asked again until none is missing. */
  private async gather(request: number, before: number | null, previous: Version[]) {
    const query = new URLSearchParams({ environment: this.name(), search: this.asked() });
    if (before !== null) query.set('before', String(before));
    this.gathering.set(true);
    try {
      let complete = false;
      while (!complete) {
        const part = await this.api.get<HistoryPart>(`/components/${this.id()}/history?${query}`);
        if (request !== this.request) return;
        complete = !part.incomplete || Boolean(part.failure) || this.connection.away();
        if (part.versions.length > 0 || complete) {
          this.versions.set([...previous, ...part.versions]);
        }
        this.next.set(part.next);
      }
    } finally {
      if (request === this.request) this.gathering.set(false);
    }
  }

  private async fail(request: number, error: unknown) {
    if (error instanceof ApiProblem && error.code === 'signedOut') await this.session.forget();
    else if (request === this.request) this.failed.set(true);
  }
}

const matches = (text: string, search: string) => fold(text).includes(fold(search));
