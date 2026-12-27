import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { expiryOf } from '../connections/expiry';
import type { Connection } from '../connections/providers';
import { Api } from '../core/api';
import { elapsed, plural } from '../core/text';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { NeedsConnection } from '../ui/needs-connection';
import { Note } from '../ui/note';
import { Soldier } from '../ui/soldier';
import { TargetIcon } from '../ui/target-icon';
import { CheckFailures } from './check-failures';
import {
  componentLabel,
  type ProjectSummary,
  summaryBadges,
  targetsOf,
  versionLabel,
} from './project-details';
import { Refresher } from './refresher';

@Component({
  imports: [
    NeedsConnection,
    Badge,
    CheckFailures,
    Icon,
    LoadError,
    Note,
    Page,
    RouterLink,
    Soldier,
    TargetIcon,
  ],
  template: `
    <nx-page heading="Proyectos">
      @if (!projects.failure() && projects.value()?.length !== 0) {
        <ng-container action>
          <a nxNeedsConnection class="icon-button filled phone-only" routerLink="new" aria-label="Nuevo proyecto">
            <nx-icon name="plus" [size]="22" />
          </a>
          <a nxNeedsConnection class="button primary wide-only" routerLink="new">
            <nx-icon name="plus" [size]="18" />
            Nuevo proyecto
          </a>
        </ng-container>
      }
      @if (projects.value(); as all) {
        <nx-check-failures
          kind="wait"
          [checks]="failing()"
          [busy]="refresher.pending().size > 0"
          (retry)="retry($event)"
        />
        @if (expiring(); as expiry) {
          <nx-note [kind]="expiry.kind">
            <span class="label-main">Token de Vercel</span>
            <span class="label-sub">{{ expiry.label }}</span>
            <a nxNeedsConnection action class="button" routerLink="/connections/vercel/token">Cambiar</a>
          </nx-note>
        }
        @for (approval of approvals(); track approval.id) {
          <nx-note kind="wait">
            <span class="label-main">{{ approval.name }}</span>
            <span class="label-sub"><span class="mono">{{ approval.version }}</span> para PRO</span>
            <a nxNeedsConnection action class="button" [routerLink]="['/operations', approval.id]">Revisar</a>
          </nx-note>
        }
        @if (cards(); as cards) {
          @if (cards.length) {
            <ul class="cards">
              @for (project of cards; track project.id) {
                <li>
                  <a class="card project" [routerLink]="[project.id]">
                    <span class="identity-row">
                      <span class="lines">
                        <span class="label-main title">{{ project.name }}</span>
                        <span class="label-sub">{{ project.detail }}</span>
                      </span>
                      <nx-icon class="chevron" name="chevron" [size]="18" />
                    </span>
                    @if (project.targets.length) {
                      <span class="tiles">
                        @for (target of project.targets; track target) {
                          <nx-target-icon [target]="target" [small]="true" />
                        }
                      </span>
                      <span class="badges">
                        @for (badge of project.badges; track badge.label) {
                          <nx-badge [kind]="badge.kind">{{ badge.label }}</nx-badge>
                        }
                      </span>
                    }
                  </a>
                </li>
              }
            </ul>
          } @else {
            <div class="empty">
              <nx-soldier class="large" mood="asleep" />
              <h2>Sin proyectos</h2>
              <a nxNeedsConnection class="button primary" routerLink="new">
                <nx-icon name="plus" [size]="18" />
                Crear proyecto
              </a>
            </div>
          }
        }
      } @else if (projects.failure()) {
        <nx-load-error text="No se han podido cargar" (retry)="projects.load()" />
      } @else {
        <ul class="cards" aria-busy="true">
          @for (card of [1, 2, 3]; track card) {
            <li class="card project">
              <span class="skeleton text"></span>
              <span class="skeleton text short"></span>
              <span class="tiles">
                @for (tile of [1, 2, 3]; track tile) {
                  <span class="skeleton tile"></span>
                }
              </span>
              <span class="skeleton pill"></span>
            </li>
          }
        </ul>
      }
    </nx-page>
  `,
})
export class Projects {
  private readonly api = inject(Api);
  protected readonly refresher = new Refresher();
  protected readonly projects = createLoader(() => this.api.get<ProjectSummary[]>('/projects'));
  private readonly connections = createLoader(() => this.api.get<Connection[]>('/connections'));
  protected readonly expiring = computed(() => {
    const vercel = this.connections.value()?.find(({ provider }) => provider === 'vercel');
    const expiry = vercel && expiryOf(vercel);
    return expiry && expiry.kind !== 'ok' ? expiry : undefined;
  });
  protected readonly failing = computed(() =>
    (this.projects.value() ?? []).flatMap((project) =>
      project.components.flatMap(({ id, name, target, checkFailure, failingProvider }) =>
        checkFailure
          ? {
              id,
              name: target === 'npm' ? name : componentLabel(project.name, name),
              target,
              provider: failingProvider ?? null,
              reason: checkFailure,
            }
          : [],
      ),
    ),
  );
  protected readonly approvals = computed(() =>
    (this.projects.value() ?? [])
      .flatMap((project) =>
        project.components.map(({ name, approval }) => ({
          approval,
          name: componentLabel(project.name, name),
        })),
      )
      .flatMap(({ name, approval }) =>
        approval
          ? [{ id: approval.id, name, version: versionLabel({ ...approval, number: null }, 'pro') }]
          : [],
      ),
  );
  protected readonly cards = computed(() =>
    this.projects.value()?.map(({ id, name, lastActivityAt, components }) => ({
      id,
      name,
      targets: targetsOf(components),
      badges: summaryBadges(components),
      detail: [
        components.length
          ? plural(components.length, 'componente', 'componentes')
          : 'Sin componentes',
        ...(lastActivityAt ? [elapsed(lastActivityAt)] : []),
      ].join(' · '),
    })),
  );

  protected async retry(ids: string[]) {
    await this.refresher.refresh(ids, () => {});
    await this.projects.load();
  }
}
