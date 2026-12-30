import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ConfigurationEntry } from '../configuration/configuration-entry';
import { Api } from '../core/api';
import { displayName, plural, problemText, relativeTime, since } from '../core/text';
import { AutoDeployPause } from '../deploy/auto-deploy-pause';
import { type Activity, type EnvironmentName, isOpen, type Version } from '../deploy/deployment';
import { Dot } from '../deploy/dot';
import { type Release, ReleaseSheet } from '../deploy/release-sheet';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { EnvironmentTag } from '../ui/environment-tag';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { NeedsConnection } from '../ui/needs-connection';
import { Note } from '../ui/note';
import type { NextVersion } from '../versions/version';
import { CheckFailure } from './check-failure';
import { Commits } from './commits';
import { DeploymentHistory } from './deployment-history';
import { Executions } from './executions';
import { failedCheck } from './failed-checks';
import {
  byImportance,
  type Commit,
  deployedLabel,
  type Environment,
  type FullComponent,
  lastCheck,
  providerNames,
  type StateBadge,
  shortCommit,
  stateBadge,
  versionLabel,
} from './project-details';
import { isStale, Refresher } from './refresher';
import { waitsForCi } from './status';
import { StatusBar } from './status-bar';
import { StatusWatch } from './status-watch';

@Component({
  imports: [
    NeedsConnection,
    AutoDeployPause,
    Executions,
    ReleaseSheet,
    Badge,
    CheckFailure,
    ConfigurationEntry,
    Commits,
    DeploymentHistory,
    Dot,
    EnvironmentTag,
    Icon,
    LoadError,
    Note,
    Page,
    RouterLink,
    StatusBar,
  ],
  providers: [StatusWatch],
  template: `
    <nx-page [heading]="component.value()?.name ?? 'Componente'" [back]="back()">
      @if (component.value()) {
        <ng-container action>
          <a nxNeedsConnection class="icon-button phone-only" routerLink="settings" aria-label="Ajustes">
            <nx-icon name="gear" [size]="22" />
          </a>
          <a nxNeedsConnection class="button wide-only" routerLink="settings">
            <nx-icon name="gear" [size]="18" />
            Ajustes
          </a>
          @if (usesWorkflows()) {
            @if (creatable()) {
              <a nxNeedsConnection class="button wide-only" [class.primary]="!waitsForCi()" routerLink="versions/new">
                <nx-icon name="tag" [size]="18" />
                {{ createLabel() }}
              </a>
            } @else {
              <button class="button primary wide-only" type="button" disabled>
                <nx-icon name="tag" [size]="18" />
                {{ createLabel() }}
              </button>
            }
          }
        </ng-container>
      }
      @if (component.value(); as current) {
        <div [class.columns]="listsBeside()">
          <div class="column">
            @if (failing(); as check) {
              <nx-check-failure
                [check]="check"
                [repository]="current.repository"
                [since]="lastData()"
                [busy]="checking()"
                (retry)="refresh()"
              />
            } @else if (!next.value() && ahead() && !listsBelow()) {
              <nx-note kind="wait" icon="warning">{{ ahead() }}</nx-note>
            }
            @if (activity.value()?.autoDeployPaused) {
              <nx-auto-deploy-pause
                [componentId]="current.id"
                [provider]="provider()"
                (resumed)="activity.load()"
              />
            }
            <nx-status-bar [of]="current.name" [components]="[current]" [ready]="next.value()?.tag" />
            <div class="environments">
              @for (environment of environments(); track environment.name) {
                <section class="card" [attr.aria-label]="environment.name.toUpperCase()">
                  <div class="identity-row">
                    <nx-environment-tag [name]="environment.name" />
                    <span class="lines"></span>
                    @if (environment.waiting) {
                      <span class="skeleton pill"></span>
                    } @else {
                      <nx-badge [kind]="environment.badge.kind" [icon]="environment.badge.icon">{{ environment.badge.label }}</nx-badge>
                    }
                  </div>
                  @if (environment.waiting) {
                    <span class="skeleton text"></span>
                    <span class="skeleton text short"></span>
                  } @else {
                    @if (environment.version) {
                      <div>
                        <span class="version-main">{{ environment.version }}</span>
                        @if (environment.deployed?.title) {
                          <span class="label-main">{{ environment.deployed?.title }}</span>
                        }
                        <span class="label-sub">{{ environment.detail }}</span>
                      </div>
                    }
                    <div class="actions wrapping">
                      @if (usesWorkflows()) {
                        @if (environment.name === 'pre' || !createsVersions()) {
                          <a nxNeedsConnection
                            class="button"
                            routerLink="deploy"
                            [queryParams]="{ environment: environment.name }"
                          >
                            <nx-icon name="rocket" [size]="18" />
                            Desplegar
                          </a>
                        }
                        @if (environment.name === 'pre') {
                          <a nxNeedsConnection class="button" routerLink="merge">
                            <nx-icon name="git" [size]="18" />
                            Mezclar rama
                          </a>
                        }
                        <a class="button ghost" routerLink="history">
                          <nx-icon name="retry" [size]="18" />
                          Historial
                        </a>
                      } @else {
                        @if (environment.empty) {
                          <a nxNeedsConnection
                            class="button primary"
                            routerLink="deploy"
                            [queryParams]="{ environment: environment.name }"
                          >
                            <nx-icon name="rocket" [size]="18" />
                            Desplegar
                          </a>
                        }
                        @if (environment.release; as next) {
                          <button nxNeedsConnection class="button primary" type="button" (click)="release.set(next)">
                            <nx-icon name="rocket" [size]="18" />
                            {{ next.label }}
                          </button>
                        }
                        @if (environment.url) {
                      <a nxNeedsConnection class="button" [class.ghost]="environment.release" [href]="environment.url" target="_blank" rel="noopener">
                        <nx-icon name="external" [size]="18" />
                        Abrir
                      </a>
                    }
                    }
                    </div>
                  }
                </section>
              }
            </div>
            @if (current.target === 'server') {
              <nx-configuration-entry [componentId]="current.id" [environments]="environmentNames()" />
            }
          </div>
            @if (listsBeside()) {
              <section class="column">
                <h2>{{ pendingText() }}</h2>
                <nx-commits [commits]="pending.value() ?? []" />
              </section>
            }
        </div>
        @if (listsBelow()) {
          <section class="column">
            <h2>{{ pendingText() }}</h2>
            <nx-commits [commits]="pending.value() ?? []" />
          </section>
        }
        @if (next.value(); as version) {
          <section class="column">
            @if (version.commits.length) {
              <h2>{{ unreleased() }}</h2>
              <nx-commits [commits]="version.commits" />
            } @else {
              <h2>Cambios sin versión</h2>
              <p class="card all-released">
                <nx-dot status="passed" />
                <strong>{{ version.latest ? 'Todo está en ' + version.latest : 'Sin cambios' }}</strong>
              </p>
            }
          </section>
        }
        @if (usesWorkflows() && activity.value()?.operations?.length) {
          <section class="column">
            <h2>Ejecuciones</h2>
            <nx-executions [operations]="activity.value()?.operations ?? []" />
          </section>
        } @else if (current.deployments.length) {
          <section class="column">
            <h2>Despliegues en PRO</h2>
            <nx-deployment-history
              [componentId]="current.id"
              [deployments]="current.deployments"
              [versions]="busy() ? [] : (versions.value()?.versions ?? [])"
              [operations]="activity.value()?.operations ?? []"
              (goBack)="goBack($event)"
            />
          </section>
        }
      } @else if (component.failure()) {
        <nx-load-error [text]="failureText()" (retry)="component.load()" />
      } @else {
        <div class="environments" aria-busy="true">
          <span class="skeleton half-block"></span>
          <span class="skeleton half-block"></span>
        </div>
        <span class="skeleton heading"></span>
        <span class="skeleton half-block"></span>
      }
      @if (component.value() && usesWorkflows()) {
        <ng-container foot>
          @if (creatable()) {
            <a nxNeedsConnection class="button fills phone-only" [class.primary]="!waitsForCi()" routerLink="versions/new">
              <nx-icon name="tag" [size]="18" />
              {{ createLabel() }}
            </a>
          } @else {
            <button class="button primary phone-only" type="button" disabled>
              <nx-icon name="tag" [size]="18" />
              {{ createLabel() }}
            </button>
          }
        </ng-container>
      }
    </nx-page>
    @if (release(); as chosen) {
      <nx-release-sheet
        [component]="component.value()!"
        [release]="chosen"
        (closed)="leave($event)"
        (finished)="settle()"
      />
    }
  `,
})
export class ComponentPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly refresher = new Refresher();
  private readonly watch = inject(StatusWatch);
  readonly id = input.required<string>();

  protected readonly component = createLoader(async () => {
    const component = await this.api.get<FullComponent>(this.path());
    if (component.target === 'npm') {
      await this.router.navigateByUrl(`/libraries/${component.id}`, { replaceUrl: true });
      return undefined;
    }
    if (isStale(component)) void this.refresh();
    return component;
  });
  /** Null while the component does not say how its versions are created. */
  protected readonly next = createLoader(() =>
    this.api.get<NextVersion | null>(`${this.path()}/version`),
  );
  protected readonly createsVersions = computed(
    () => this.usesWorkflows() && this.next.value() !== null && !this.next.failure(),
  );
  protected readonly creatable = computed(() => {
    const next = this.next.value();
    if (this.busy() || (next === undefined && !this.next.failure())) return false;
    return !next || next.tag !== null || next.commits.length > 0;
  });
  protected readonly createLabel = computed(() => `Crear ${this.next.value()?.tag ?? 'versión'}`);
  protected readonly unreleased = computed(() =>
    plural(this.next.value()?.commits.length ?? 0, 'cambio sin versión', 'cambios sin versión'),
  );
  protected readonly pending = createLoader(() => this.api.get<Commit[]>(`${this.path()}/pending`));

  protected readonly activity = createLoader(() =>
    this.api.get<Activity>(`${this.path()}/operations`),
  );
  protected readonly versions = createLoader(() =>
    this.api.get<{ versions: Version[] }>(`${this.path()}/history?environment=pro`),
  );
  protected readonly release = signal<Release | undefined>(undefined);
  protected readonly running = computed(() => this.activity.value()?.operations.find(isOpen));
  private readonly busyEnvironments = computed(() =>
    (this.activity.value()?.operations ?? [])
      .filter(({ status }) => status === 'running')
      .map(({ environment }) => environment),
  );
  protected readonly busy = computed(() => this.busyEnvironments().includes('pro'));
  protected readonly provider = computed(
    () => providerNames[this.component.value()?.target ?? 'server'],
  );
  /** Their versions are built by a workflow, so any of them can be chosen for each environment. */
  protected readonly usesWorkflows = computed(() =>
    ['server', 'mobile'].includes(this.component.value()?.target ?? ''),
  );

  protected readonly back = computed(() => {
    const project = this.component.value()?.project;
    return project
      ? { path: `/projects/${project.id}`, label: project.name }
      : { path: '/projects', label: 'Proyectos' };
  });
  protected readonly failureText = computed(() => problemText(this.component.failure()));
  protected readonly checking = computed(() => this.refresher.pending().size > 0);
  protected readonly failing = computed(() => {
    const component = this.component.value();
    return component && failedCheck(component);
  });
  protected readonly lastData = computed(() => {
    const component = this.component.value();
    const checkedAt = component && lastCheck(component);
    return checkedAt ? since(checkedAt) : '';
  });
  protected readonly environments = computed(() =>
    [...(this.component.value()?.environments ?? [])].sort(this.inOrder).map((environment) => ({
      ...environment,
      release: this.releaseOf(environment),
      empty:
        environment.name === 'pre' &&
        environment.state.kind === 'neverDeployed' &&
        !this.busyEnvironments().includes('pre'),
      version: deployedLabel(environment),
      detail: this.detail(environment),
      badge: this.badge(environment),
      waiting: this.checking() && !environment.checkedAt,
    })),
  );
  protected readonly environmentNames = computed(() =>
    (['pre', 'pro'] as const).filter((name) =>
      this.component.value()?.environments.some((environment) => environment.name === name),
    ),
  );
  protected readonly ahead = computed(() => {
    const { environments = [], versionSource } = this.component.value() ?? {};
    // The list of what has no version yet already tells it.
    if (versionSource && !this.next.failure()) return undefined;
    const pro = environments.find(({ name }) => name === 'pro');
    const pre = environments.find(({ name }) => name === 'pre');
    if (pro?.state.kind !== 'pending' && pro?.state.kind !== 'diverged') return undefined;
    const source = versionSource ?? (pre?.deployed ? (pre.branch ?? 'PRE') : pro.branch);
    const changes = plural(pro.state.commits, 'cambio', 'cambios');
    return `${source} va ${changes} por delante de PRO`;
  });
  protected readonly listsBelow = computed(
    () => this.usesWorkflows() && !this.createsVersions() && !!this.pending.value()?.length,
  );
  /** With a PRE environment, its card already tells what is waiting. */
  protected readonly listsBeside = computed(
    () =>
      !this.usesWorkflows() && this.environments().length === 1 && !!this.pending.value()?.length,
  );
  protected readonly pendingText = computed(() =>
    plural(this.pending.value()?.length ?? 0, 'cambio sin desplegar', 'cambios sin desplegar'),
  );

  protected readonly waitsForCi = computed(() => waitsForCi(this.watch.ci()));

  constructor() {
    effect(() => {
      this.watch.follow(this.path(), () => this.catchUp());
    });
  }

  protected goBack(version: Version) {
    this.release.set({
      name: versionLabel(version, 'pro'),
      purpose: 'return',
      request: { environment: 'pro', returnTo: version.externalId },
    });
  }

  /** What was launched may have ended before anything could show it running. */
  protected async leave(operationId: string | undefined) {
    this.release.set(undefined);
    void this.watch.refresh();
    await this.activity.load();
    if (operationId && !this.running()) void this.refresh();
  }

  protected settle() {
    this.release.set(undefined);
    this.catchUp();
  }

  private catchUp() {
    void this.activity.load();
    void this.refresh();
  }

  protected refresh() {
    return this.refresher.refresh([this.id()], (component) => {
      this.component.set(component);
      void this.pending.load();
      void this.versions.load();
      void this.next.load();
    });
  }

  private readonly inOrder = (one: Environment, other: Environment) =>
    this.usesWorkflows() ? byImportance(other, one) : byImportance(one, other);

  private releaseOf({ name, deployed, available, state }: Environment) {
    const component = this.component.value();
    const production = component?.environments.find((candidate) => candidate.name === 'pro');
    const waits = ['pending', 'diverged', 'neverDeployed'].includes(production?.state.kind ?? '');
    if (!component?.repository || !waits) return undefined;
    const promotes = component.environments.length > 1;
    if (promotes !== (name === 'pre')) return undefined;
    const next = promotes ? deployed : available;
    const ref = next?.version ?? next?.commit;
    if (!next || !ref || this.busy() || state.kind === 'running') return undefined;
    return {
      label: promotes ? 'Pasar a PRO' : `Desplegar ${next.version ?? shortCommit(ref)}`,
      purpose: promotes ? ('promote' as const) : ('deploy' as const),
      request: { environment: 'pro' as EnvironmentName, ref },
    };
  }

  private path() {
    return `/components/${this.id()}`;
  }

  private detail({ name, branch, deployed }: Environment) {
    if (!deployed) return '';
    const { commit, version, number, at } = deployed;
    const numbered = !version && number && name === 'pro';
    const origin = numbered && commit ? shortCommit(commit) : branch;
    const parts = [origin, at && relativeTime(at)].filter(Boolean).join(' · ');
    return origin ? parts : displayName(parts);
  }

  private badge({ name, state, deployed }: Environment): StateBadge {
    if (state.kind === 'running' || state.kind === 'failed' || state.kind === 'neverDeployed') {
      return stateBadge(state);
    }
    if (state.kind === 'unknown' && !deployed) return stateBadge(state);
    return { kind: 'ok', label: name === 'pro' ? 'Activa' : 'Lista' };
  }
}
