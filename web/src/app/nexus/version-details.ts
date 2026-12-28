import { Component, computed, effect, inject, input } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { displayName } from '../core/text';
import type { ReleaseNotes } from '../deploy/deployment';
import { Dot } from '../deploy/dot';
import { actionNames } from '../schedules/schedule';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { HowDone } from './how';
import {
  badgeOfJourney,
  dotOf,
  failureOf,
  type Journey,
  type JourneyStep,
  momentOfStep,
  nameOfStep,
} from './journey';
import { changesOf } from './nexus';
import { ReturnButton } from './return-button';
import { RunDecisions } from './run-decisions';
import { momentOf, type NexusSchedule } from './schedule';
import { VersionNotes } from './version-notes';

type VersionSchedule = Omit<NexusSchedule, 'run'> & { username: string | null };

type VersionJourney = Journey & {
  version: string;
  official: boolean;
  steps: JourneyStep[];
  notes: ReleaseNotes | null;
  schedule: VersionSchedule | null;
  waiting: { id: string; scheduleId: string } | null;
  installable: boolean;
  previous: string | null;
};

const REFRESH_WHILE_WAITING = 30_000;
const REFRESH_WHILE_DEPLOYING = 5_000;

/** Everything that has happened to a version, with what can still be done about it. */
@Component({
  imports: [
    Badge,
    Dot,
    HowDone,
    Icon,
    LoadError,
    Page,
    ReturnButton,
    RouterLink,
    RunDecisions,
    VersionNotes,
  ],
  template: `
    <nx-page [heading]="version()" [back]="back">
      @if (badge(); as mark) {
        <nx-badge mark [kind]="mark.kind" [icon]="mark.icon">{{ mark.label }}</nx-badge>
      }
      @if (journey.value(); as found) {
        <div class="columns">
          <div class="column">
            <section class="card journey">
              <h2>Recorrido</h2>
              <ol class="journey-steps">
                @for (step of steps(); track $index) {
                  <li>
                    @if (step.deploymentId; as deployment) {
                      <a
                        class="journey-step"
                        [routerLink]="['/nexus/deployments', deployment]"
                        [queryParams]="step.kind === 'deploying' ? {} : { past: true }"
                      >
                        <nx-dot [status]="step.dot" />
                        <span class="lines">
                          <span class="label-main">{{ step.name }}</span>
                          @if (step.failure) {
                            <span class="journey-failure">{{ step.failure }}</span>
                          }
                          <nx-how [scheduled]="step.scheduled" [author]="step.author" />
                        </span>
                        <span class="moment">{{ step.moment }}</span>
                        <nx-icon class="chevron" name="chevron" [size]="18" />
                      </a>
                    } @else {
                      <div class="journey-step">
                        <nx-dot [status]="step.dot" />
                        <span class="lines">
                          <span class="label-main">{{ step.name }}</span>
                          @if (step.failure) {
                            <span class="journey-failure">{{ step.failure }}</span>
                          }
                          <nx-how [scheduled]="step.scheduled" [author]="step.author" />
                        </span>
                        <span class="moment">{{ step.moment }}</span>
                        <span class="chevron-space"></span>
                      </div>
                    }
                  </li>
                }
              </ol>
              @if (found.waiting; as run) {
                <nx-run-decisions
                  [path]="'/admin/nexus/schedules/' + run.scheduleId + '/runs/' + run.id"
                  (changed)="journey.load()"
                  (stale)="journey.load()"
                />
              } @else if (deploying(); as deployment) {
                <div class="run-actions">
                  <a class="button" [routerLink]="['/nexus/deployments', deployment]">
                    Ver despliegue
                  </a>
                </div>
              } @else if (found.previous; as previous) {
                <nx-return-button [version]="previous" (stale)="journey.load()" />
              } @else if (found.installable) {
                <div class="run-actions">
                  <a
                    class="button"
                    [class.primary]="found.state !== 'retired'"
                    routerLink="/nexus"
                    [queryParams]="{ confirm: true }"
                  >
                    <nx-icon name="rocket" [size]="18" />
                    {{ found.planned ? 'Desplegar ahora' : 'Desplegar ' + found.version }}
                  </a>
                </div>
              }
            </section>
            @if (found.schedule; as schedule) {
              <div class="list">
                <a class="row" [routerLink]="['/nexus/schedules', schedule.id]">
                  <span class="lines">
                    <span class="label-sub">{{ programmed(schedule) }}</span>
                    <span class="label-main">{{ names[schedule.action] }}</span>
                    <span class="label-sub">{{ moment(schedule) }}</span>
                  </span>
                  <nx-icon class="chevron" name="chevron" [size]="18" />
                </a>
              </div>
            }
          </div>
          @if (changes(); as count) {
            <section class="card version-card-wide">
              <div class="column-head">
                <h2>Cambios</h2>
                <span class="muted">{{ count }}</span>
              </div>
              <nx-version-notes [notes]="found.notes" />
            </section>
          }
        </div>
      } @else if (journey.failure()) {
        <nx-load-error (retry)="journey.load()" />
      } @else {
        <div class="columns" role="status" aria-label="Cargando">
          <span class="skeleton block"></span>
          <span class="skeleton half-block"></span>
        </div>
      }
    </nx-page>
  `,
})
export class NexusVersionPage {
  private readonly api = inject(Api);
  readonly version = input.required<string>();

  protected readonly names = actionNames;
  protected readonly back = {
    path: '/nexus/history',
    label: 'Historial',
    query: inject(ActivatedRoute).snapshot.queryParams,
  };
  protected readonly journey = createLoader(() =>
    this.api.get<VersionJourney>(`/admin/nexus/history/${encodeURIComponent(this.version())}`),
  );
  protected readonly badge = computed(() => {
    const found = this.journey.value();
    return found && badgeOfJourney(found, found.official);
  });
  protected readonly steps = computed(() =>
    (this.journey.value()?.steps ?? []).map((step) => ({
      ...step,
      dot: dotOf(step),
      name: nameOfStep(step),
      moment: momentOfStep(step),
      failure: step.kind === 'failed' ? failureOf(step) : undefined,
    })),
  );
  protected readonly deploying = computed(
    () => this.steps().find(({ kind }) => kind === 'deploying')?.deploymentId,
  );
  protected readonly changes = computed(
    () => changesOf(this.journey.value()?.notes ?? null).length,
  );

  constructor() {
    effect((onCleanup) => {
      const delay = this.deploying()
        ? REFRESH_WHILE_DEPLOYING
        : this.journey.value()?.waiting && REFRESH_WHILE_WAITING;
      if (!delay) return;
      const timer = setInterval(() => void this.journey.load(), delay);
      onCleanup(() => clearInterval(timer));
    });
  }

  protected programmed({ username }: VersionSchedule) {
    return username ? `Programado por ${displayName(username)}` : 'Programado';
  }

  protected moment(schedule: VersionSchedule) {
    return momentOf(schedule);
  }
}
