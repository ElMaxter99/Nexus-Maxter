import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Api, type Identity } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { displayName } from '../core/text';
import { Toasts } from '../core/toasts';
import {
  type EnvironmentName,
  providers,
  type ComponentDetails as ReleasedComponent,
  type ReleaseNotes,
} from '../deploy/deployment';
import { Dot } from '../deploy/dot';
import { createFollower } from '../deploy/follow-operation';
import { type Release, ReleaseSheet } from '../deploy/release-sheet';
import { deploymentProblem, inSentence } from '../deploy/wording';
import { HowDone } from '../nexus/how';
import { changesOf } from '../nexus/nexus';
import { VersionNotes } from '../nexus/version-notes';
import { actionNames, type Schedule, summary } from '../schedules/schedule';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import type { IconName } from '../ui/icons';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { NeedsConnection } from '../ui/needs-connection';
import { Note } from '../ui/note';
import { type Target, TargetIcon } from '../ui/target-icon';
import { targetNames } from './project-details';
import {
  badgeOfJourney,
  dotOf,
  failureText,
  type Journey,
  type JourneyStep,
  momentOfStep,
  nameOfStep,
} from './version-journey';

type Return = { externalId: string; method: 'instant' | 'build' | 'workflow' };

type VersionJourney = Journey & {
  name: string;
  steps: JourneyStep[];
  component: { id: string; name: string; target: Target; projectId: string };
  notes: ReleaseNotes | null;
  notesFailure: string | null;
  changesUrl: string;
  url: string | null;
  returnTo: Return | null;
  previous: (Return & { name: string }) | null;
  deployable: { environment: EnvironmentName; ref: string } | null;
  schedule: Schedule | null;
  scheduledBy: string | null;
  waiting: { id: string; scheduleId: string } | null;
};

type Offer = { label: string; icon: IconName; main: boolean; release: Release };
type Busy = 'deploy' | 'skip' | 'release';

const REFRESH_WHILE_WAITING = 30_000;

/** Everything that has happened to a version, with what can still be done about it. */
@Component({
  imports: [
    Badge,
    Dot,
    HowDone,
    Icon,
    LoadError,
    NeedsConnection,
    Note,
    Page,
    ReleaseSheet,
    RouterLink,
    TargetIcon,
    VersionNotes,
  ],
  template: `
    <nx-page class="version-journey" [heading]="journey.value()?.name ?? 'Versión'" [back]="back()">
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
                    @if (step.operationId; as operation) {
                      <a class="journey-step" [routerLink]="['/operations', operation]">
                        <nx-dot [status]="step.dot" />
                        <span class="lines">
                          <span class="label-main">{{ step.name }}</span>
                          @if (step.failure) {
                            <span class="journey-failure">{{ step.failure }}</span>
                          }
                          <nx-how [scheduled]="step.scheduled" [author]="step.author" [tellsOutside]="true" />
                          <span class="moment phone-only">{{ step.moment }}</span>
                        </span>
                        <span class="moment wide-only">{{ step.moment }}</span>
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
                          <nx-how [scheduled]="step.scheduled" [author]="step.author" [tellsOutside]="true" />
                          <span class="moment phone-only">{{ step.moment }}</span>
                        </span>
                        <span class="moment wide-only">{{ step.moment }}</span>
                        <span class="chevron-space"></span>
                      </div>
                    }
                  </li>
                }
              </ol>
              @if (underway() || found.waiting || offer() || found.url) {
                <div class="run-actions">
                  @if (underway(); as operation) {
                    <a nxNeedsConnection class="button" [routerLink]="['/operations', operation]">
                      {{ found.state === 'approval' ? 'Revisar' : 'Ver despliegue' }}
                    </a>
                  } @else if (found.waiting; as run) {
                    <button
                      nxNeedsConnection
                      class="button primary"
                      type="button"
                      [disabled]="busy()"
                      (click)="decide('deploy', run)"
                    >
                      <nx-icon [name]="busy() === 'deploy' ? 'spinner' : 'rocket'" [size]="18" />
                      Pasar a PRO ahora
                    </button>
                    <button
                      nxNeedsConnection
                      class="button"
                      type="button"
                      [disabled]="busy()"
                      (click)="decide('skip', run)"
                    >
                      No desplegar
                    </button>
                  } @else if (offer(); as next) {
                    <button
                      nxNeedsConnection
                      class="button"
                      [class.primary]="next.main"
                      type="button"
                      [disabled]="busy()"
                      (click)="open(next.release)"
                    >
                      <nx-icon [name]="busy() ? 'spinner' : next.icon" [size]="18" />
                      {{ next.label }}
                    </button>
                  }
                  @if (found.url; as url) {
                    <a nxNeedsConnection class="button" [href]="url" target="_blank" rel="noopener">
                      <nx-icon name="external" [size]="18" />
                      Abrir
                    </a>
                  }
                </div>
              }
            </section>
            @if (found.schedule; as schedule) {
              <div class="list">
                <a class="row" [routerLink]="['/schedules', schedule.id]">
                  <span class="lines">
                    <span class="label-sub">{{ programmed(found.scheduledBy) }}</span>
                    <span class="label-main">{{ actionNames[schedule.action] }}</span>
                    <span class="label-sub">{{ summary(schedule) }}</span>
                  </span>
                  <nx-icon class="chevron" name="chevron" [size]="18" />
                </a>
              </div>
            }
          </div>
          <div class="column">
            <section class="card version-card-wide">
              <div class="column-head">
                <h2>Cambios</h2>
                @if (changes(); as count) {
                  <span class="muted">{{ count }}</span>
                }
              </div>
              @if (changes()) {
                <nx-version-notes [notes]="found.notes" />
              } @else if (found.notesFailure) {
                <nx-note kind="bad">
                  GitHub no responde
                  <button action class="button" type="button" (click)="journey.load()">Reintentar</button>
                </nx-note>
              }
              <a nxNeedsConnection class="button ghost to-start" [href]="found.changesUrl" target="_blank" rel="noopener">
                <nx-icon name="external" [size]="18" />
                Ver en GitHub
              </a>
            </section>
            <div class="list">
              <a class="row" [routerLink]="['/components', found.component.id]">
                <nx-target-icon [target]="found.component.target" [small]="true" />
                <span class="lines">
                  <span class="label-main">{{ found.component.name }}</span>
                  <span class="label-sub">{{ targetNames[found.component.target] }}</span>
                </span>
                <nx-icon class="chevron" name="chevron" [size]="18" />
              </a>
            </div>
          </div>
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
    @if (release(); as chosen) {
      <nx-release-sheet
        [component]="component()!"
        [release]="chosen"
        (closed)="leave()"
        (finished)="leave()"
      />
    }
  `,
})
export class VersionPage {
  private readonly api = inject(Api);
  private readonly confirmation = inject(Confirmation);
  private readonly toasts = inject(Toasts);
  private readonly filters = inject(ActivatedRoute).snapshot.queryParams;

  readonly id = input.required<string>();
  readonly version = input.required<string>();

  protected readonly actionNames = actionNames;
  protected readonly targetNames = targetNames;
  protected readonly summary = summary;

  protected readonly journey = createLoader(() =>
    this.api.get<VersionJourney>(
      `/components/${this.id()}/history/${encodeURIComponent(this.version())}`,
    ),
  );
  protected readonly busy = signal<Busy | false>(false);
  protected readonly component = signal<ReleasedComponent | undefined>(undefined);
  protected readonly release = signal<Release | undefined>(undefined);
  private readonly follow = createFollower(() => void this.journey.load());

  protected readonly back = computed(() => {
    const projectId = this.journey.value()?.component.projectId;
    return {
      path: projectId ? `/projects/${projectId}/history` : `/components/${this.id()}/history`,
      label: 'Historial',
      query: this.filters,
    };
  });
  protected readonly badge = computed(() => {
    const found = this.journey.value();
    if (!found) return undefined;
    const failed = found.steps.findLast(({ kind }) => kind === 'failed');
    return badgeOfJourney(found, failed?.reason ?? null);
  });
  protected readonly steps = computed(() =>
    (this.journey.value()?.steps ?? []).map((step) => ({
      ...step,
      dot: dotOf(step),
      name: nameOfStep(step),
      moment: momentOfStep(step),
      failure: step.kind === 'failed' ? failureText(step.reason) : undefined,
    })),
  );
  private readonly deploying = computed(
    () => this.steps().find(({ kind }) => kind === 'deploying')?.operationId ?? undefined,
  );
  protected readonly underway = computed(
    () =>
      this.deploying() ??
      this.steps().find(({ kind }) => kind === 'approval')?.operationId ??
      undefined,
  );
  protected readonly changes = computed(
    () => changesOf(this.journey.value()?.notes ?? null).length,
  );
  /** What can be done now with this version, or with the one before it. */
  protected readonly offer = computed((): Offer | undefined => {
    const found = this.journey.value();
    if (!found) return undefined;
    const { state, goal, name, places, returnTo, previous, deployable } = found;
    const goBack = ({ externalId, method }: Return, to: string, label: string): Offer => ({
      label: method === 'build' ? 'Compilar y desplegar' : label,
      icon: method === 'build' ? 'rocket' : 'retry',
      main: false,
      release: {
        name: to,
        purpose: method === 'build' ? 'build' : 'return',
        request: { environment: goal, returnTo: externalId },
      },
    });
    if (state === 'active') {
      return previous
        ? goBack(previous, previous.name, `Volver a ${inSentence(previous.name)}`)
        : undefined;
    }
    if (state === 'previous')
      return returnTo ? goBack(returnTo, name, 'Volver a esta versión') : undefined;
    if (state !== 'pending' && state !== 'failed' && state !== 'retired') return undefined;
    if (!deployable) return returnTo ? goBack(returnTo, name, `Desplegar ${name}`) : undefined;
    const promotes = goal === 'pro' && places.pre !== null && state !== 'retired';
    return {
      label: promotes ? 'Pasar a PRO' : `Desplegar ${inSentence(name)}`,
      icon: 'rocket',
      main: state !== 'retired',
      release: { name, purpose: promotes ? 'promote' : 'deploy', request: deployable },
    };
  });

  constructor() {
    effect(() => this.follow(this.deploying()));
    effect((onCleanup) => {
      if (!this.journey.value()?.waiting) return;
      const timer = setInterval(() => void this.journey.load(), REFRESH_WHILE_WAITING);
      onCleanup(() => clearInterval(timer));
    });
  }

  protected decide(
    decision: 'deploy' | 'skip',
    { id, scheduleId }: { id: string; scheduleId: string },
  ) {
    return this.act(decision, async (identity) => {
      const path = `/schedules/${encodeURIComponent(scheduleId)}/runs/${id}/${decision}`;
      await this.api.post(path, undefined, { identity });
      await this.journey.load();
    });
  }

  protected open(release: Release) {
    return this.act('release', async () => {
      this.component.set(await this.api.get<ReleasedComponent>(`/components/${this.id()}`));
      this.release.set(release);
    });
  }

  protected programmed(username: string | null) {
    return username ? `Programado por ${displayName(username)}` : 'Programado';
  }

  protected leave() {
    this.release.set(undefined);
    void this.journey.load();
  }

  private async act(busy: Busy, act: (identity?: Identity) => Promise<void>) {
    if (this.busy()) return;
    this.busy.set(busy);
    try {
      if ((await this.confirmation.launch(act)) === cancelled) return;
    } catch (error) {
      const target = this.journey.value()?.component.target ?? 'server';
      this.toasts.show(deploymentProblem(error, providers[target]), 'bad');
      void this.journey.load();
    } finally {
      this.busy.set(false);
    }
  }
}
