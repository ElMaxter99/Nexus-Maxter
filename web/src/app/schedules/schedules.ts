import { Component, computed, effect, inject, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { EnvironmentTag } from '../ui/environment-tag';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { NeedsConnection } from '../ui/needs-connection';
import { Note } from '../ui/note';
import { type Target, TargetIcon } from '../ui/target-icon';
import { actionNames, contentName, reasonsOf, type Schedule, stateOf, summary } from './schedule';
import { ScheduleChanges } from './schedule-changes';
import { ScheduleTabs } from './schedule-tabs';

const REFRESH_WHILE_WAITING = 30_000;

/** A version that is created once its CI passes. */
type Awaited = {
  componentId: string;
  component: string;
  target: Target;
  tag: string;
  deploys: boolean;
};

@Component({
  imports: [
    NeedsConnection,
    Badge,
    EnvironmentTag,
    Icon,
    LoadError,
    Note,
    Page,
    RouterLink,
    ScheduleTabs,
    TargetIcon,
  ],
  template: `
    <nx-page heading="Programados">
      @if (!unreachable() && !empty()) {
        <ng-container action>
          <a nxNeedsConnection class="icon-button filled phone-only" routerLink="/schedules/new" aria-label="Programar">
            <nx-icon name="plus" [size]="22" />
          </a>
          <a nxNeedsConnection class="button primary wide-only" routerLink="/schedules/new">
            <nx-icon name="plus" [size]="18" />
            Programar
          </a>
        </ng-container>
      }
      <nx-schedule-tabs />
      @if (unreachable()) {
        <nx-load-error (retry)="schedules.load()" />
      } @else if (empty()) {
        <div class="empty">
          <span class="emblem accent"><nx-icon name="clock" [size]="32" /></span>
          <h2>Nada programado</h2>
          <a nxNeedsConnection class="button primary" routerLink="/schedules/new">
            <nx-icon name="plus" [size]="18" />
            Programar
          </a>
        </div>
      } @else {
        @for (schedule of blocked(); track schedule.id) {
          <div class="schedule-notice">
            <nx-note kind="bad">
              {{ schedule.component }} no se ha desplegado: {{ reasonsOf(schedule) }}
              <ng-container action>
                @if (schedule.checksUrl; as url) {
                  <a nxNeedsConnection class="button" [href]="url" target="_blank" rel="noopener">Ver ejecución</a>
                }
                <a nxNeedsConnection class="button primary" [routerLink]="['/schedules', schedule.id, 'edit']">
                  Reprogramar
                </a>
              </ng-container>
            </nx-note>
          </div>
        }
        <ul class="schedule-cards" [attr.aria-busy]="!schedules.value()">
          @for (awaited of pending(); track awaited.componentId) {
            <li class="card schedule-card">
              <div class="identity-row">
                <nx-target-icon [target]="awaited.target" />
                <span class="lines">
                  <a class="label-main cover" [routerLink]="createPath(awaited)">{{
                    awaited.component
                  }}</a>
                  <span class="label-sub">Al pasar la CI</span>
                </span>
                @if (awaited.deploys) {
                  <nx-environment-tag name="pro" />
                }
              </div>
              <p class="schedule-what">
                {{ actionNames[awaited.deploys ? 'both' : 'create'] }} ·
                <span class="version mono">{{ awaited.tag }}</span>
              </p>
              <div><nx-badge kind="wait">CI en curso</nx-badge></div>
            </li>
          }
          @for (schedule of schedules.value(); track schedule.id) {
            <li class="card schedule-card">
              <div class="identity-row">
                <nx-target-icon [target]="schedule.target" />
                <span class="lines">
                  <a class="label-main cover" [routerLink]="['/schedules', schedule.id]">{{
                    schedule.component
                  }}</a>
                  <span class="label-sub">{{ summary(schedule) }}</span>
                </span>
                @if (schedule.action !== 'create') {
                  <nx-environment-tag [name]="schedule.environment" />
                }
              </div>
              @if (schedule.status === 'blocked' && !schedule.run) {
                <nx-note kind="bad">{{ reasonsOf(schedule) }}</nx-note>
                <div class="actions">
                  @if (schedule.checksUrl; as url) {
                    <a nxNeedsConnection class="button" [href]="url" target="_blank" rel="noopener">Ver ejecución</a>
                  }
                  <a nxNeedsConnection class="button primary" [routerLink]="['/schedules', schedule.id, 'edit']">
                    Reprogramar
                  </a>
                </div>
              } @else {
                <p class="schedule-what">
                  {{ actionNames[schedule.action] }} ·
                  <span class="version" [class.mono]="namesRelease(schedule)">{{
                    contentName(schedule)
                  }}</span>
                </p>
                <div>
                  @let state = stateOf(schedule);
                  <nx-badge [kind]="state.kind" [icon]="state.icon">{{ state.label }}</nx-badge>
                </div>
              }
            </li>
          }
          @if (!schedules.value()) {
            @for (card of [1, 2, 3]; track card) {
              <li class="card">
                <span class="identity-row">
                  <span class="skeleton tile large"></span>
                  <span class="lines stack tight">
                    <span class="skeleton text"></span>
                    <span class="skeleton text short"></span>
                  </span>
                </span>
                <span class="skeleton text"></span>
              </li>
            }
          }
        </ul>
        <table class="table schedule-table">
          <thead>
            <tr>
              <th scope="col">Componente</th>
              <th scope="col">Qué</th>
              <th scope="col">Versión</th>
              <th scope="col">Entorno</th>
              <th scope="col">Cuándo</th>
              <th scope="col">Estado</th>
            </tr>
          </thead>
          <tbody>
            @for (awaited of pending(); track awaited.componentId) {
              <tr>
                <th scope="row">
                  <span class="identity-row">
                    <nx-target-icon [target]="awaited.target" />
                    <a [routerLink]="createPath(awaited)">{{ awaited.component }}</a>
                  </span>
                </th>
                <td>{{ actionNames[awaited.deploys ? 'both' : 'create'] }}</td>
                <td class="version mono">{{ awaited.tag }}</td>
                <td>
                  @if (awaited.deploys) {
                    <nx-environment-tag name="pro" />
                  }
                </td>
                <td class="muted">Al pasar la CI</td>
                <td><nx-badge kind="wait">CI en curso</nx-badge></td>
              </tr>
            }
            @for (schedule of schedules.value(); track schedule.id) {
              <tr>
                <th scope="row">
                  <span class="identity-row">
                    <nx-target-icon [target]="schedule.target" />
                    <a [routerLink]="['/schedules', schedule.id]">{{ schedule.component }}</a>
                  </span>
                </th>
                <td>{{ actionNames[schedule.action] }}</td>
                <td class="version" [class.mono]="namesRelease(schedule)">
                  {{ contentName(schedule) }}
                </td>
                <td>
                  @if (schedule.action !== 'create') {
                    <nx-environment-tag [name]="schedule.environment" />
                  }
                </td>
                <td class="muted">{{ summary(schedule) }}</td>
                <td>
                  @let state = stateOf(schedule);
                  <nx-badge [kind]="state.kind" [icon]="state.icon">{{ state.label }}</nx-badge>
                </td>
              </tr>
            }
            @if (!schedules.value()) {
              @for (row of [1, 2, 3]; track row) {
                <tr>
                  @for (cell of [1, 2, 3, 4, 5, 6]; track cell) {
                    <td><span class="skeleton text"></span></td>
                  }
                </tr>
              }
            }
          </tbody>
        </table>
      }
    </nx-page>
  `,
})
export class Schedules {
  private readonly api = inject(Api);
  protected readonly reasonsOf = reasonsOf;
  protected readonly actionNames = actionNames;
  protected readonly contentName = contentName;
  protected readonly namesRelease = ({ release }: Schedule) =>
    !!release && release.kind !== 'latest';
  protected readonly stateOf = (schedule: Schedule) => stateOf(schedule);
  protected readonly summary = (schedule: Schedule) => summary(schedule);

  protected readonly schedules = createLoader(() => this.api.get<Schedule[]>('/schedules'));
  private readonly awaited = createLoader(() => this.api.get<Awaited[]>('/versions/awaited'));
  protected readonly pending = computed(() => this.awaited.value() ?? []);
  protected readonly createPath = ({ componentId }: Awaited) =>
    `/components/${componentId}/versions/new`;
  protected readonly empty = computed(
    () => this.schedules.value()?.length === 0 && this.pending().length === 0,
  );
  protected readonly unreachable = computed(
    () => !this.schedules.value() && !!this.schedules.failure(),
  );
  protected readonly blocked = computed(() =>
    (this.schedules.value() ?? []).filter(({ status, run }) => status === 'blocked' && !run),
  );
  private readonly waiting = computed(
    () =>
      this.pending().length > 0 ||
      this.schedules.value()?.some(({ waitingUntil, run }) => waitingUntil || run?.unfinished),
  );

  constructor() {
    const changes = inject(ScheduleChanges);
    effect(() => {
      if (changes.count() > 0) untracked(() => void this.schedules.load());
    });
    effect((onCleanup) => {
      if (!this.waiting()) return;
      const timer = setInterval(() => {
        void this.schedules.load();
        void this.awaited.load();
      }, REFRESH_WHILE_WAITING);
      onCleanup(() => clearInterval(timer));
    });
  }
}
