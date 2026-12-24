import { Component, computed, inject, input } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { displayName, plural, problemText, relativeTime, since } from '../core/text';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { EnvironmentTag } from '../ui/environment-tag';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { CheckFailures } from './check-failures';
import { Commits } from './commits';
import { DeploymentHistory } from './deployment-history';
import {
  byImportance,
  type Commit,
  deployedLabel,
  type Environment,
  type FullComponent,
  hasFailedCheck,
  lastCheck,
  type StateBadge,
  shortCommit,
  stateBadge,
} from './project-details';
import { isStale, Refresher } from './refresher';

@Component({
  imports: [
    Badge,
    CheckFailures,
    Commits,
    DeploymentHistory,
    EnvironmentTag,
    Icon,
    LoadError,
    Note,
    Page,
    RouterLink,
  ],
  template: `
    <nx-page [heading]="component.value()?.name ?? 'Componente'" [back]="back()">
      @if (component.value()) {
        <ng-container action>
          <a class="icon-button phone-only" routerLink="settings" aria-label="Ajustes">
            <nx-icon name="gear" [size]="22" />
          </a>
          <a class="button wide-only" routerLink="settings">
            <nx-icon name="gear" [size]="18" />
            Ajustes
          </a>
        </ng-container>
      }
      @if (component.value(); as current) {
        <div [class.columns]="listsPending()">
          <div class="column">
            @if (failedCheck()) {
              <nx-check-failures
                [targets]="[current.target]"
                [since]="lastData()"
                [busy]="checking()"
                (retry)="refresh()"
              />
            } @else if (ahead()) {
              <nx-note kind="wait" icon="warning">{{ ahead() }}</nx-note>
            }
            <div class="environments">
              @for (environment of environments(); track environment.name) {
                <section class="card" [attr.aria-label]="environment.name.toUpperCase()">
                  <div class="identity-row">
                    <nx-environment-tag [name]="environment.name" />
                    <span class="lines"></span>
                    @if (environment.waiting) {
                      <span class="skeleton pill"></span>
                    } @else {
                      <nx-badge [kind]="environment.badge.kind">{{ environment.badge.label }}</nx-badge>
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
                    @if (environment.url) {
                      <a class="button" [href]="environment.url" target="_blank" rel="noopener">
                        <nx-icon name="external" [size]="18" />
                        Abrir
                      </a>
                    }
                  }
                </section>
              }
            </div>
          </div>
            @if (listsPending()) {
              <section class="column">
                <h2>{{ pendingText() }}</h2>
                <nx-commits [commits]="pending.value() ?? []" />
              </section>
            }
        </div>
        @if (current.deployments.length) {
          <section class="column">
            <h2>Despliegues en PRO</h2>
            <nx-deployment-history [deployments]="current.deployments" />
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
    </nx-page>
  `,
})
export class ComponentPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly refresher = new Refresher();
  readonly componentId = input.required<string>();

  protected readonly component = createLoader(async () => {
    const component = await this.api.get<FullComponent>(this.path());
    if (component.target === 'npm') {
      await this.router.navigateByUrl(`/libraries/${component.id}`, { replaceUrl: true });
      return undefined;
    }
    if (isStale(component)) void this.refresh();
    return component;
  });
  protected readonly pending = createLoader(() => this.api.get<Commit[]>(`${this.path()}/pending`));

  protected readonly back = computed(() => {
    const project = this.component.value()?.project;
    return project
      ? { path: `/projects/${project.id}`, label: project.name }
      : { path: '/projects', label: 'Proyectos' };
  });
  protected readonly failureText = computed(() => problemText(this.component.failure()));
  protected readonly checking = computed(() => this.refresher.pending().size > 0);
  protected readonly failedCheck = computed(() => {
    const component = this.component.value();
    return !!component && hasFailedCheck(component);
  });
  protected readonly lastData = computed(() => {
    const component = this.component.value();
    const checkedAt = component && lastCheck(component);
    return checkedAt ? since(checkedAt) : '';
  });
  protected readonly environments = computed(() =>
    [...(this.component.value()?.environments ?? [])].sort(byImportance).map((environment) => ({
      ...environment,
      version: deployedLabel(environment),
      detail: this.detail(environment),
      badge: this.badge(environment),
      waiting: this.checking() && !environment.checkedAt,
    })),
  );
  protected readonly ahead = computed(() => {
    const environments = this.component.value()?.environments ?? [];
    const pro = environments.find(({ name }) => name === 'pro');
    const pre = environments.find(({ name }) => name === 'pre');
    if (pro?.state.kind !== 'pending' && pro?.state.kind !== 'diverged') return undefined;
    const source = pre ? (pre.branch ?? 'PRE') : pro.branch;
    const changes = plural(pro.state.commits, 'cambio', 'cambios');
    return `${source} va ${changes} por delante de PRO`;
  });
  /** With a PRE environment, its card already tells what is waiting. */
  protected readonly listsPending = computed(
    () => this.environments().length === 1 && !!this.pending.value()?.length,
  );
  protected readonly pendingText = computed(() =>
    plural(this.pending.value()?.length ?? 0, 'cambio sin desplegar', 'cambios sin desplegar'),
  );

  protected refresh() {
    return this.refresher.refresh([this.componentId()], (component) => {
      this.component.set(component);
      void this.pending.load();
    });
  }

  private path() {
    return `/components/${this.componentId()}`;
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
