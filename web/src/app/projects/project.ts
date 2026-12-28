import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { plural, problemText } from '../core/text';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { NeedsConnection } from '../ui/needs-connection';
import { type Target, TargetIcon } from '../ui/target-icon';
import { CheckFailures } from './check-failures';
import { ComponentRow } from './component-row';
import { failedChecks } from './failed-checks';
import { ProjectHistoryCard } from './history-card';
import {
  type ComponentDetails,
  checkFailure,
  type ProjectDetails,
  summaryBadges,
} from './project-details';
import { isStale, Refresher } from './refresher';
import { StatusBar } from './status-bar';
import { StatusWatch } from './status-watch';

type Group = { name: string; targets: Target[] };

const backend: Group[] = [{ name: 'Backend', targets: ['server', 'render'] }];
const clients: Group[] = [
  { name: 'Web', targets: ['vercel'] },
  { name: 'App móvil', targets: ['mobile'] },
];

@Component({
  imports: [
    NeedsConnection,
    Badge,
    CheckFailures,
    ComponentRow,
    Icon,
    LoadError,
    NgTemplateOutlet,
    Page,
    ProjectHistoryCard,
    RouterLink,
    StatusBar,
    TargetIcon,
  ],
  providers: [StatusWatch],
  template: `
    <nx-page [heading]="project.value()?.name ?? 'Proyecto'" [back]="back">
      @if (project.value()) {
        <ng-container action>
          <a nxNeedsConnection class="icon-button phone-only" routerLink="settings" aria-label="Ajustes">
            <nx-icon name="gear" [size]="22" />
          </a>
          <a nxNeedsConnection class="button wide-only" routerLink="settings">
            <nx-icon name="gear" [size]="18" />
            Ajustes
          </a>
          @if (components().length) {
            <a nxNeedsConnection
              class="icon-button filled phone-only"
              routerLink="components/new"
              aria-label="Añadir componente"
            >
              <nx-icon name="plus" [size]="22" />
            </a>
            <a nxNeedsConnection class="button primary wide-only" routerLink="components/new">
              <nx-icon name="plus" [size]="18" />
              Añadir componente
            </a>
          }
        </ng-container>
      }
      @if (project.value()) {
        @if (components().length) {
          <nx-check-failures
            [checks]="failing()"
            [busy]="refresher.pending().size > 0"
            (retry)="refresh($event)"
          />
          <nx-status-bar [of]="project.value()!.name" [components]="components()" />
          <div class="groups" [class.paired]="paired()">
            <ng-container [ngTemplateOutlet]="lists" [ngTemplateOutletContext]="{ $implicit: backend() }" />
            @if (clients().length) {
              <div class="clients">
                <ng-container
                  [ngTemplateOutlet]="lists"
                  [ngTemplateOutletContext]="{ $implicit: clients() }"
                />
              </div>
            }
            @if (libraries().count) {
              <section class="column">
                <h2>Librerías</h2>
                <div class="list">
                  <a class="row" routerLink="/libraries">
                    <nx-target-icon target="npm" [small]="true" />
                    <span class="lines">
                      <span class="label-main">{{ libraries().label }}</span>
                      <span class="label-sub">npm</span>
                    </span>
                    @if (libraries().badge; as badge) {
                      <nx-badge [kind]="badge.kind">{{ badge.label }}</nx-badge>
                    }
                    <nx-icon class="chevron" name="chevron" [size]="18" />
                  </a>
                </div>
              </section>
            }
          </div>
          @if (backend().length || clients().length) {
            <nx-project-history-card [projectId]="projectId()" />
          }
          <ng-template #lists let-groups>
            @for (group of groups; track group.name) {
              <section class="column">
                <h2>{{ group.name }}</h2>
                <ul class="list">
                  @for (component of group.components; track component.id) {
                    <li>
                      <nx-component-row
                        [component]="component"
                        [prepared]="prepared.value()?.[component.id]"
                        [checking]="refresher.pending().has(component.id)"
                      />
                    </li>
                  }
                </ul>
              </section>
            }
          </ng-template>
        } @else {
          <div class="empty">
            <span class="emblem accent"><nx-icon name="package" [size]="32" /></span>
            <h2>Sin componentes</h2>
            <a nxNeedsConnection class="button primary" routerLink="components/new">
              <nx-icon name="plus" [size]="18" />
              Añadir componente
            </a>
          </div>
        }
      } @else if (project.failure()) {
        <nx-load-error [text]="failureText()" (retry)="project.load()" />
      } @else {
        <div class="groups paired" aria-busy="true">
          @for (group of [1, 2, 3]; track group) {
            <div class="column">
              <span class="skeleton heading"></span>
              <div class="card">
                <div class="identity-row">
                  <span class="skeleton tile"></span>
                  <span class="lines stack tight">
                    <span class="skeleton text"></span>
                    <span class="skeleton text short"></span>
                  </span>
                </div>
                <div class="version-pairs">
                  <span class="skeleton pill"></span>
                  <span class="skeleton pill"></span>
                </div>
              </div>
            </div>
          }
        </div>
      }
    </nx-page>
  `,
})
export class ProjectPage {
  private readonly api = inject(Api);
  readonly projectId = input.required<string>();
  protected readonly back = { path: '/projects', label: 'Proyectos' };
  protected readonly refresher = new Refresher();
  protected readonly project = createLoader(async () => {
    const project = await this.api.get<ProjectDetails>(`/projects/${this.projectId()}`);
    void this.refresh(
      project.components.filter((component) => isStale(component)).map(({ id }) => id),
    );
    return project;
  });
  protected readonly prepared = createLoader(() =>
    this.api.get<Record<string, string>>(`/projects/${this.projectId()}/versions`),
  );
  protected readonly failureText = computed(() => problemText(this.project.failure()));
  protected readonly components = computed(() => this.project.value()?.components ?? []);
  protected readonly failing = computed(() => failedChecks(this.components()));
  protected readonly backend = computed(() => this.fill(backend));
  protected readonly clients = computed(() => this.fill(clients));
  protected readonly paired = computed(
    () => this.clients().length > 0 && (this.backend().length > 0 || this.libraries().count > 0),
  );
  protected readonly libraries = computed(() => {
    const libraries = this.components().filter(({ target }) => target === 'npm');
    const [badge] = summaryBadges(
      libraries.map((library) => ({ ...library, checkFailure: checkFailure(library) })),
    );
    return {
      count: libraries.length,
      label: plural(libraries.length, 'librería', 'librerías'),
      badge: badge?.label === 'Correcto' ? { ...badge, label: 'Al día' } : badge,
    };
  });

  constructor() {
    const watch = inject(StatusWatch);
    effect(() => {
      watch.follow(`/projects/${this.projectId()}`, (ids) => {
        void this.refresh(ids);
        void this.prepared.load();
      });
    });
  }

  protected refresh(ids: string[]) {
    return this.refresher.refresh(ids, (updated) => this.replace(updated));
  }

  private fill(groups: Group[]) {
    return groups
      .map(({ name, targets }) => ({
        name,
        components: this.components().filter(({ target }) => targets.includes(target)),
      }))
      .filter(({ components }) => components.length > 0);
  }

  private replace(updated: ComponentDetails) {
    const project = this.project.value();
    if (!project) return;
    const components = project.components.map((component) =>
      component.id === updated.id ? updated : component,
    );
    this.project.set({ ...project, components });
  }
}
