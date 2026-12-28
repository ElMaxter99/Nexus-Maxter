import { Component, computed, DestroyRef, effect, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { Toasts } from '../core/toasts';
import type { Stage, StageStatus } from '../deploy/deployment';
import { Dot } from '../deploy/dot';
import { poll } from '../deploy/poll';
import { StageLog } from '../deploy/stage-log';
import {
  clockTime,
  deploymentProblem,
  duration,
  longDuration,
  shortCommit,
} from '../deploy/wording';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { NeedsConnection } from '../ui/needs-connection';
import { Note } from '../ui/note';
import { Progress } from '../ui/progress';
import { Branches } from './branches';
import { Merges } from './merges';
import { refusalText, type Version } from './version';

const FOLLOW_EVERY = 3_000;
const REHEARSAL = 'rehearsal';
const CREATION = 'creation';
/** Stands for the workflow until GitHub tells its jobs. */
const LAUNCH = 'launch';

const badges = {
  running: { kind: 'run', label: 'En curso' },
  succeeded: { kind: 'ok', label: 'Correcto' },
  failed: { kind: 'bad', label: 'Fallo' },
} as const;

@Component({
  imports: [
    Badge,
    Branches,
    Dot,
    Icon,
    LoadError,
    Merges,
    NeedsConnection,
    Note,
    Page,
    Progress,
    RouterLink,
    StageLog,
  ],
  template: `
    <nx-page [heading]="finished() ? 'Crear versión' : name()" [back]="back()" [task]="true">
      @if (version.value(); as current) {
        @if (finished()) {
          <div class="empty publication-done">
            <span class="emblem ok"><nx-icon name="check" [size]="32" /></span>
            <h2>{{ current.tag }} {{ deployed() ? 'en PRO' : 'creada' }}</h2>
            <p class="muted">{{ elapsed() }}</p>
            <nx-branches class="created-branches" [version]="current" />
            <div class="stack tight">
              <a class="button primary" [href]="releaseUrl()" target="_blank" rel="noopener">
                <nx-icon name="external" [size]="18" />
                Ver en GitHub
              </a>
              <a class="button ghost" [routerLink]="back().path">Volver al componente</a>
            </div>
          </div>
        } @else {
          <div class="run-heading">
            <p class="run-version">
              <span class="mono">{{ current.tag }}</span>
              <span class="muted">{{ elapsed() }}</span>
            </p>
            @if (status() === 'cancelled') {
              <span class="badge off">
                <nx-icon name="close" [size]="14" [weight]="2.25" />
                Cancelado
              </span>
            } @else {
              <nx-badge [kind]="badge().kind">{{ badge().label }}</nx-badge>
            }
          </div>
          @if (silentSince(); as text) {
            <nx-note kind="wait">
              {{ text }}
              <button action class="button" type="button" (click)="version.load()">Reintentar</button>
            </nx-note>
          }
          <div class="pipeline">
            <ol class="stages card">
              @for (stage of stages(); track stage.id) {
                <li>
                  <button
                    type="button"
                    [disabled]="stage.status === 'waiting'"
                    [attr.aria-current]="stage.id === selected()?.id ? 'step' : null"
                    (click)="picked.set(stage.id)"
                  >
                    <nx-dot [status]="stage.status" />
                    <span class="lines">{{ stage.name }}</span>
                    <span class="mono muted">{{ time(stage) }}</span>
                  </button>
                </li>
              }
            </ol>
            @if (selected(); as stage) {
              <section class="column" [attr.aria-label]="stage.name">
                @if (stage.id === rehearsalKey) {
                  <h2>Ensayo de ramas</h2>
                  <nx-merges [merges]="current.merges" />
                } @else if (stage.id === creationKey) {
                  @if (current.status === 'refused') {
                    <nx-note kind="bad">{{ refusal() }}</nx-note>
                    <h2>Nada ha cambiado</h2>
                  } @else {
                    <h2>{{ stage.name }}</h2>
                  }
                  <nx-branches [version]="current" />
                } @else {
                  @if (stage.status === 'failed') {
                    @if (inPro(); as active) {
                      <nx-note kind="bad">PRO sigue en {{ active }}</nx-note>
                    }
                    <h2>{{ current.tag }} creada</h2>
                    <nx-branches [version]="current" />
                  } @else {
                    <h2>{{ stage.name }}</h2>
                  }
                  @if (stage.id === launchKey) {
                    @if (stage.status === 'failed') {
                      <nx-note kind="bad">Ningún workflow ha empezado</nx-note>
                    } @else {
                      <span class="skeleton half-block" aria-busy="true"></span>
                    }
                  } @else if (stage.status === 'running' && stage.steps.length) {
                    <nx-progress label="Pasos" [done]="doneSteps()" [total]="stage.steps.length" />
                    <ul class="list checks">
                      @for (step of stage.steps; track $index) {
                        <li>
                          <nx-dot [status]="step.status" />
                          <span
                            class="lines"
                            [class.muted]="step.status === 'waiting' || step.status === 'skipped'"
                          >
                            {{ step.name }}
                          </span>
                          <span class="mono muted">{{ time(step) }}</span>
                        </li>
                      }
                    </ul>
                  } @else {
                    <nx-stage-log
                      provider="GitHub"
                      [operationId]="current.operation!.id"
                      [stageId]="stage.id"
                      [status]="stage.status"
                      [url]="current.operation!.url"
                    />
                  }
                }
              </section>
            }
          </div>
        }
      } @else if (version.failure()) {
        <nx-load-error (retry)="version.load()" />
      } @else {
        <div class="run-heading" aria-busy="true">
          <span class="lines stack tight">
            <span class="skeleton text short"></span>
            <span class="skeleton text"></span>
          </span>
          <span class="skeleton badge"></span>
        </div>
        <div class="pipeline">
          <div class="stages card">
            @for (row of [1, 2, 3, 4]; track row) {
              <span class="stage-placeholder">
                <span class="skeleton dot"></span>
                <span class="skeleton text"></span>
              </span>
            }
          </div>
          <span class="skeleton block column"></span>
        </div>
      }
      @if (version.value() && !finished()) {
        <ng-container foot>
          @if (version.value()?.status === 'refused') {
            <a nxNeedsConnection class="button primary" [routerLink]="['/components', id(), 'versions', 'new']">
              <nx-icon name="retry" [size]="18" />
              Volver a ensayar
            </a>
          } @else if (repeatable()) {
            <button nxNeedsConnection class="button primary" type="button" [disabled]="busy()" (click)="retry()">
              <nx-icon [name]="busy() ? 'spinner' : 'retry'" [size]="18" />
              Repetir despliegue
            </button>
          } @else {
            <a class="button grow" [href]="runUrl()" target="_blank" rel="noopener">
              <nx-icon name="external" [size]="18" />
              Ver en GitHub
            </a>
          }
        </ng-container>
      }
    </nx-page>
  `,
})
export class VersionProgress {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);
  private readonly confirmation = inject(Confirmation);

  readonly id = input.required<string>();
  readonly versionId = input.required<string>();

  protected readonly rehearsalKey = REHEARSAL;
  protected readonly creationKey = CREATION;
  protected readonly launchKey = LAUNCH;
  protected readonly version = createLoader(() => this.read());
  protected readonly picked = signal<string | undefined>(undefined);
  protected readonly busy = signal(false);
  private readonly now = signal(Date.now());
  private readonly answeredAt = signal(0);
  private readonly operation = computed(() => this.version.value()?.operation ?? undefined);

  protected readonly name = computed(() => this.version.value()?.component.name ?? 'Crear versión');
  protected readonly deployed = computed(() => this.operation()?.status === 'succeeded');
  protected readonly finished = computed(() => {
    const version = this.version.value();
    return this.deployed() || (version?.status === 'created' && !version.operation);
  });
  protected readonly back = computed(() => ({
    path: `/components/${this.id()}`,
    label: this.finished() ? this.name() : 'Componente',
  }));
  protected readonly status = computed(() => {
    if (this.version.value()?.status === 'refused') return 'failed';
    const status = this.operation()?.status;
    if (status === 'failed' || status === 'succeeded' || status === 'cancelled') return status;
    return 'running';
  });
  protected readonly badge = computed(() => {
    const status = this.status();
    return badges[status === 'cancelled' ? 'failed' : status];
  });
  protected readonly refusal = computed(() => {
    const version = this.version.value();
    return version ? refusalText(version) : '';
  });
  protected readonly inPro = computed(() => {
    const { replacedVersion, replacedCommit } = this.operation() ?? {};
    return replacedVersion ?? (replacedCommit ? shortCommit(replacedCommit) : undefined);
  });
  protected readonly elapsed = computed(() => {
    const version = this.version.value();
    if (!version) return '';
    const end =
      version.status === 'refused' || !version.operation
        ? version.finishedAt
        : version.operation.finishedAt;
    return longDuration(version.createdAt, end, this.now());
  });
  protected readonly stages = computed((): Stage[] => {
    const version = this.version.value();
    if (!version) return [];
    const { status, createdAt, rehearsedAt, startedAt, finishedAt, operation } = version;
    const jobs = operation?.stages ?? [];
    const launch = { id: LAUNCH, name: 'Desplegar en PRO', startedAt: null, finishedAt: null };
    return [
      {
        id: REHEARSAL,
        name: 'Ensayo',
        status: 'succeeded',
        startedAt: createdAt,
        finishedAt: rehearsedAt,
        steps: [],
      },
      {
        id: CREATION,
        name: 'Alinear ramas y crear tag',
        status: status === 'refused' ? 'failed' : 'succeeded',
        startedAt,
        finishedAt,
        steps: [],
      },
      ...(jobs.length > 0 ? jobs : [{ ...launch, status: this.launchStatus(version), steps: [] }]),
    ];
  });
  protected readonly selected = computed(() => {
    const stages = this.stages();
    return (
      stages.find(({ id }) => id === this.picked()) ??
      stages.find(({ status }) => status === 'running' || status === 'failed') ??
      stages.findLast(({ status }) => status !== 'waiting')
    );
  });
  protected readonly doneSteps = computed(
    () =>
      this.selected()?.steps.filter(({ status }) => status === 'succeeded' || status === 'skipped')
        .length ?? 0,
  );
  protected readonly repeatable = computed(() => {
    const operation = this.operation();
    return (
      !!operation?.externalId && (operation.status === 'failed' || operation.status === 'cancelled')
    );
  });
  protected readonly silentSince = computed(() => {
    if (this.status() !== 'running') return undefined;
    if (this.version.failure()) return `Sin conexión desde las ${clockTime(this.answeredAt())}`;
    return this.operation()?.staleReason
      ? `GitHub no responde desde las ${clockTime(this.answeredAt())}`
      : undefined;
  });
  protected readonly releaseUrl = computed(
    () => `${this.repositoryUrl()}/releases/tag/${this.version.value()?.tag}`,
  );
  protected readonly runUrl = computed(
    () => this.operation()?.url ?? `${this.repositoryUrl()}/actions`,
  );
  private readonly watch = poll(
    () => this.version.load(),
    () => (this.operation()?.status === 'running' ? FOLLOW_EVERY : null),
  );

  constructor() {
    const ticking = setInterval(() => this.now.set(Date.now()), 1_000);
    inject(DestroyRef).onDestroy(() => clearInterval(ticking));
    effect(() => {
      const version = this.version.value();
      if (!version) return;
      if (version.status === 'created' || version.status === 'refused') this.watch();
      else {
        void this.router.navigate(['/components', this.id(), 'versions', 'new'], {
          replaceUrl: true,
        });
      }
    });
  }

  protected time({ startedAt, finishedAt }: Pick<Stage, 'startedAt' | 'finishedAt'>) {
    return duration(startedAt, finishedAt ?? this.operation()?.finishedAt ?? null, this.now());
  }

  protected async retry() {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      const retried = await this.confirmation.launch((identity) =>
        this.api.post(
          `/operations/${this.operation()?.id}/retry`,
          { confirmation: 'PRO' },
          { identity },
        ),
      );
      if (retried !== cancelled) this.picked.set(undefined);
    } catch (error) {
      this.toasts.show(deploymentProblem(error, 'GitHub'), 'bad');
    } finally {
      await this.version.load();
      this.busy.set(false);
    }
  }

  private launchStatus({ status, operation }: Version): StageStatus {
    if (status === 'refused') return 'waiting';
    if (operation?.status === 'failed') return 'failed';
    return operation?.status === 'cancelled' ? 'skipped' : 'running';
  }

  private repositoryUrl() {
    return `https://github.com/${this.version.value()?.component.repository}`;
  }

  private async read() {
    const version = await this.api.get<Version>(`/versions/${this.versionId()}`);
    const { operation } = version;
    if (!operation?.staleReason) this.answeredAt.set(Date.now());
    else if (!this.answeredAt()) {
      this.answeredAt.set(Date.parse(operation.checkedAt ?? operation.createdAt));
    }
    return version;
  }
}
