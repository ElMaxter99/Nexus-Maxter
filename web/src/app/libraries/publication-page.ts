import {
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { Toasts } from '../core/toasts';
import type { Operation, Stage } from '../deploy/deployment';
import { Dot, type DotStatus } from '../deploy/dot';
import { poll } from '../deploy/poll';
import { StageLog } from '../deploy/stage-log';
import {
  clockTime,
  deploymentProblem,
  duration,
  longDuration,
  shortCommit,
  stageName,
} from '../deploy/wording';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { Progress } from '../ui/progress';
import {
  accountOf,
  awaitsApproval,
  happensInNpm,
  isApproval,
  type Publication,
  packageUrl,
} from './publication';
import { Publisher } from './publisher';

const FOLLOW_EVERY = 3_000;
const FOLLOW_NPM_EVERY = 10_000;

const badges = {
  waiting: { kind: 'run', label: 'En curso' },
  running: { kind: 'run', label: 'En curso' },
  succeeded: { kind: 'ok', label: 'Correcto' },
  failed: { kind: 'bad', label: 'Fallo' },
} as const;

/** Stands for the workflow until GitHub tells its jobs. */
const launchStage = (status: Stage['status'], startedAt: string): Stage => ({
  id: 'launch',
  name: 'Enviar a npm',
  status,
  startedAt,
  finishedAt: null,
  steps: [],
});

@Component({
  imports: [Badge, Dot, Icon, LoadError, Note, Page, Progress, Publisher, RouterLink, StageLog],
  template: `
    <nx-page [heading]="published() ? 'Publicar' : name()" [back]="back()" [task]="true">
      @if (operation.value(); as current) {
        @if (published()) {
          <div class="empty publication-done">
            <span class="emblem ok"><nx-icon name="check" [size]="32" /></span>
            <h2>{{ current.version }} en npm</h2>
            <p class="muted">{{ name() }}</p>
            <div class="stack tight">
              @if (isFirst()) {
                <a class="button primary" [routerLink]="['/libraries', libraryId(), 'publisher']">
                  <nx-icon name="shield" [size]="18" />
                  Configurar publicador
                </a>
              }
              <a
                class="button"
                [class.primary]="!isFirst()"
                [href]="npmUrl()"
                target="_blank"
                rel="noopener"
              >
                <nx-icon name="external" [size]="18" />
                Ver en npm
              </a>
              <a class="button ghost" [routerLink]="back().path">Volver a la librería</a>
            </div>
          </div>
        } @else {
          <div class="run-heading">
            <p class="run-version">
              <span class="mono">{{ current.version }}</span>
              <span class="muted">{{ shortCommit(current.commit) }} · {{ elapsed() }}</span>
            </p>
            @if (current.status === 'cancelled' || current.status === 'rejected') {
              <span class="badge off">
                <nx-icon name="close" [size]="14" [weight]="2.25" />
                Cancelado
              </span>
            } @else if (waitsApproval()) {
              <nx-badge kind="wait">Por aprobar</nx-badge>
            } @else {
              <nx-badge [kind]="badges[current.status].kind">
                {{ badges[current.status].label }}
              </nx-badge>
            }
          </div>
          @if (silentSince(); as text) {
            <nx-note kind="wait">
              {{ text }}
              <button action class="button" type="button" (click)="operation.load()">
                Reintentar
              </button>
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
                    <nx-dot [status]="dotOf(stage)" />
                    <span class="lines">{{ stageName(stage.name) }}</span>
                    <span class="mono muted">{{ time(stage) }}</span>
                  </button>
                </li>
              }
            </ol>
            @if (selected(); as stage) {
              <section class="column" [attr.aria-label]="stageName(stage.name)">
                @if (happensInNpm(stage)) {
                  <h2>{{ stageName(stage.name) }}</h2>
                  @if (current.failure === 'expired') {
                    <nx-note kind="bad">Sin aprobar en npm</nx-note>
                  } @else if (waitsApproval()) {
                    <div class="card empty small">
                      <span class="emblem wait"><nx-icon name="clock" [size]="32" /></span>
                      <h3>{{ current.version }} espera tu aprobación</h3>
                      <a
                        class="button primary"
                        href="https://www.npmjs.com/"
                        target="_blank"
                        rel="noopener"
                      >
                        <nx-icon name="external" [size]="18" />
                        Abrir npm
                      </a>
                    </div>
                  } @else if (current.status === 'running') {
                    <span class="skeleton half-block" aria-busy="true"></span>
                  }
                } @else {
                  @if (rejectedPublisher() && stage.status === 'failed') {
                    <nx-note kind="bad">npm no reconoce el publicador</nx-note>
                    <nx-publisher [publication]="publication()" />
                  } @else if (current.failure === 'npmKey' && stage.status === 'failed') {
                    <h2>{{ stageName(stage.name) }}</h2>
                    <nx-note kind="bad">npm no acepta la clave</nx-note>
                    <a
                      class="button primary inline-action"
                      [routerLink]="['/connections/npm', account(), 'key']"
                      [queryParams]="{ library: libraryId(), publication: id() }"
                    >
                      <nx-icon name="key" [size]="18" />
                      Cambiar clave
                    </a>
                  } @else {
                    <div class="stage-heading">
                      <h2>{{ stageName(stage.name) }}</h2>
                      @if (current.url; as url) {
                        <a
                          class="icon-button"
                          aria-label="Abrir en GitHub"
                          [href]="url"
                          target="_blank"
                          rel="noopener"
                        >
                          <nx-icon name="external" />
                        </a>
                      }
                    </div>
                  }
                  @if (stage.id === 'launch') {
                    @if (stage.status === 'failed') {
                      <nx-note kind="bad">No se ha podido lanzar</nx-note>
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
                  } @else if (current.failure !== 'npmKey' || stage.status !== 'failed') {
                    <nx-stage-log
                      provider="GitHub"
                      [operationId]="current.id"
                      [stageId]="stage.id"
                      [status]="stage.status"
                      [url]="current.url"
                    />
                  }
                }
              </section>
            }
          </div>
        }
      } @else if (operation.failure()) {
        <nx-load-error (retry)="operation.load()" />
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
            @for (row of [1, 2, 3]; track row) {
              <span class="stage-placeholder">
                <span class="skeleton dot"></span>
                <span class="skeleton text"></span>
              </span>
            }
          </div>
          <span class="skeleton block column"></span>
        </div>
      }
      @if (unfinished(); as current) {
        <ng-container foot>
          @if (current.status === 'running') {
            <button
              class="button grow"
              type="button"
              [disabled]="busy() || silentSince() || !current.externalId"
              (click)="cancel()"
            >
              <nx-icon [name]="busy() ? 'spinner' : 'close'" [size]="18" />
              {{ inNpm() ? 'Dejar de esperar' : 'Cancelar' }}
            </button>
          } @else if (repeatable()) {
            <button class="button primary" type="button" [disabled]="busy()" (click)="retry()">
              <nx-icon [name]="busy() ? 'spinner' : 'retry'" [size]="18" />
              Repetir
            </button>
          } @else {
            <a class="button primary" [routerLink]="['/libraries', libraryId(), 'publish']">
              <nx-icon name="rocket" [size]="18" />
              Publicar
            </a>
          }
        </ng-container>
      }
    </nx-page>
  `,
})
export class PublicationPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);
  private readonly confirmation = inject(Confirmation);

  readonly libraryId = input.required<string>();
  readonly id = input.required<string>();

  protected readonly badges = badges;
  protected readonly shortCommit = shortCommit;
  protected readonly stageName = stageName;
  protected readonly happensInNpm = happensInNpm;
  protected readonly operation = createLoader(() => this.read());
  protected readonly picked = signal<string | undefined>(undefined);
  protected readonly busy = signal(false);
  private readonly cancelling = signal(false);
  private readonly now = signal(Date.now());
  private readonly answeredAt = signal(0);

  protected readonly name = computed(() => this.operation.value()?.component.name ?? 'Publicar');
  protected readonly published = computed(() => this.operation.value()?.status === 'succeeded');
  protected readonly unfinished = computed(() =>
    this.published() ? undefined : this.operation.value(),
  );
  protected readonly back = computed(() => ({
    path: `/libraries/${this.libraryId()}`,
    label: this.published() ? this.name() : 'Librería',
  }));
  protected readonly isFirst = computed(() => this.operation.value()?.replacedVersion === null);
  protected readonly account = computed(() => accountOf(this.publication().packageName));
  protected readonly npmUrl = computed(() => packageUrl(this.publication().packageName));
  protected readonly publication = computed<Publication>(() => {
    const { component, stages = [] } = this.operation.value() ?? {};
    return {
      packageName: component?.packageName ?? '',
      repository: component?.repository ?? '',
      workflow: 'publish.yml',
      command: stages.some(isApproval) ? 'npm stage publish' : 'npm publish',
    };
  });
  protected readonly elapsed = computed(() => {
    const operation = this.operation.value();
    return operation ? longDuration(operation.createdAt, operation.finishedAt, this.now()) : '';
  });
  protected readonly stages = computed(() => {
    const operation = this.operation.value();
    if (!operation) return [];
    const { stages, status, createdAt } = operation;
    if (!stages.every(happensInNpm)) return stages;
    const launch = status === 'waiting' || status === 'cancelled' ? 'skipped' : status;
    return [launchStage(launch === 'rejected' ? 'skipped' : launch, createdAt), ...stages];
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
  protected readonly waitsApproval = computed(() => {
    const operation = this.operation.value();
    return !!operation && awaitsApproval(operation);
  });
  protected readonly inNpm = computed(() =>
    this.stages().some((stage) => happensInNpm(stage) && stage.status === 'running'),
  );
  protected readonly rejectedPublisher = computed(
    () => this.operation.value()?.failure === 'publisher',
  );
  protected readonly repeatable = computed(() => {
    const operation = this.operation.value();
    return (
      operation?.status === 'failed' && this.stages().some(({ status }) => status === 'failed')
    );
  });
  protected readonly silentSince = computed(() => {
    const operation = this.operation.value();
    if (operation?.status !== 'running') return undefined;
    if (this.operation.failure()) return `Sin conexión desde las ${clockTime(this.answeredAt())}`;
    return operation.staleReason
      ? `${this.inNpm() ? 'npm' : 'GitHub'} no responde desde las ${clockTime(this.answeredAt())}`
      : undefined;
  });
  private readonly watch = poll(
    () => this.operation.load(),
    () => {
      if (this.operation.value()?.status !== 'running') return null;
      return this.inNpm() ? FOLLOW_NPM_EVERY : FOLLOW_EVERY;
    },
  );

  constructor() {
    const ticking = setInterval(() => this.now.set(Date.now()), 1_000);
    inject(DestroyRef).onDestroy(() => clearInterval(ticking));
    let known: string | undefined;
    effect(() => {
      const id = this.id();
      untracked(() => {
        if (known !== undefined && known !== id) {
          this.picked.set(undefined);
          void this.operation.load();
        }
        known = id;
      });
    });
    effect(() => {
      const status = this.operation.value()?.status;
      if (status === 'cancelled' && this.cancelling()) {
        void this.router.navigateByUrl(this.back().path, { replaceUrl: true });
      } else if (status) this.watch();
    });
  }

  protected dotOf(stage: Stage): DotStatus {
    if (this.operation.value()?.failure === 'expired' && happensInNpm(stage)) return 'failed';
    return isApproval(stage) && stage.status === 'running' ? 'approval' : stage.status;
  }

  protected time({ startedAt, finishedAt }: Pick<Stage, 'startedAt' | 'finishedAt'>) {
    const end = finishedAt ?? this.operation.value()?.finishedAt ?? null;
    return duration(startedAt, end, this.now());
  }

  protected cancel() {
    this.cancelling.set(true);
    return this.act(async () => {
      await this.api.post(`/operations/${this.id()}/cancel`);
      await this.operation.load();
    });
  }

  protected retry() {
    return this.act(async () => {
      const { operationId } = await this.api.post<{ operationId: string }>(
        `/operations/${this.id()}/retry`,
        { confirmation: this.operation.value()?.version },
      );
      await this.router.navigate(['/libraries', this.libraryId(), 'publications', operationId], {
        replaceUrl: true,
      });
    });
  }

  private async act(action: () => Promise<void>) {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      if ((await this.confirmation.guard(action)) === cancelled) this.cancelling.set(false);
    } catch (error) {
      this.cancelling.set(false);
      this.toasts.show(deploymentProblem(error, 'GitHub'), 'bad');
      await this.operation.load();
    } finally {
      this.busy.set(false);
    }
  }

  private async read() {
    const operation = await this.api.get<Operation>(`/operations/${this.id()}`);
    if (!operation.staleReason) this.answeredAt.set(Date.now());
    else if (!this.answeredAt()) {
      this.answeredAt.set(Date.parse(operation.checkedAt ?? operation.createdAt));
    }
    return operation;
  }
}
