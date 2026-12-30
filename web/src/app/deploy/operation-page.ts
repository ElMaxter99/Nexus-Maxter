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
import { Api, ApiProblem, type Identity } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { SessionStore } from '../core/session';
import { Toasts } from '../core/toasts';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { EnvironmentTag } from '../ui/environment-tag';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { NeedsConnection } from '../ui/needs-connection';
import { Note } from '../ui/note';
import { type Mood, Soldier } from '../ui/soldier';
import { Checks } from './checks';
import { ConfirmPro } from './confirm-pro';
import { type Operation, type Plan, providers } from './deployment';
import { Dot } from './dot';
import { poll } from './poll';
import { StageLog } from './stage-log';
import { APPROVAL, currentKey, timelineOf } from './timeline';
import {
  clockTime,
  deploymentProblem,
  duration,
  longDuration,
  shortCommit,
  versionName,
} from './wording';

const FOLLOW_EVERY = 3_000;

const badges = {
  waiting: { kind: 'wait', label: 'Por aprobar' },
  running: { kind: 'run', label: 'En curso' },
  succeeded: { kind: 'ok', label: 'Correcto' },
  failed: { kind: 'bad', label: 'Fallo' },
  cancelled: { kind: 'stopped', label: 'Cancelado' },
  rejected: { kind: 'stopped', label: 'Rechazado' },
} as const;

type Asking = 'approve' | 'retry';

const moods: Partial<Record<Operation['status'], Mood>> = {
  running: 'working',
  failed: 'failed',
  succeeded: 'succeeded',
};

@Component({
  imports: [
    NeedsConnection,
    Badge,
    Checks,
    ConfirmPro,
    Dot,
    EnvironmentTag,
    Icon,
    LoadError,
    Note,
    Soldier,
    Page,
    RouterLink,
    StageLog,
  ],
  template: `
    <nx-page [heading]="operation.value()?.component?.name ?? 'Despliegue'" [back]="back()">
      @if (operation.value(); as current) {
        <div class="run-heading">
          @if (moods[current.status]; as mood) {
            <nx-soldier [mood]="mood" />
          }
          <p class="run-version">
            <span class="mono">{{ name() }}</span>
            <span class="muted">
              @if (current.version) {
                {{ shortCommit(current.commit) }} ·
              }
              {{ elapsed() }}
            </span>
          </p>
          @let badge = badges[current.status];
          @if (badge.kind === 'stopped') {
            <span class="badge off">
              <nx-icon name="close" [size]="14" [weight]="2.25" />
              {{ badge.label }}
            </span>
          } @else {
            <nx-badge [kind]="badge.kind">{{ badge.label }}</nx-badge>
          }
        </div>
        @if (silentSince(); as text) {
          <nx-note kind="wait">
            {{ text }}
            <button action class="button" type="button" (click)="operation.load()">Reintentar</button>
          </nx-note>
        }
        <div class="pipeline">
          <ol class="stages card">
            @for (entry of timeline(); track entry.key) {
              <li>
                <button
                  type="button"
                  [disabled]="entry.status === 'waiting'"
                  [attr.aria-current]="entry.key === selected()?.key ? 'step' : null"
                  (click)="pick(entry.key)"
                >
                  <nx-dot [status]="entry.status" />
                  <span class="lines">{{ entry.name }}</span>
                  <span class="mono muted">{{ time(entry) }}</span>
                </button>
              </li>
            }
          </ol>
          @if (selected(); as entry) {
            <section class="column" [attr.aria-label]="entry.name">
              @if (entry.key === approvalKey) {
                <div class="card approval">
                  <p class="from-to mono">
                    <nx-environment-tag name="pro" />
                    @if (replaced(); as from) {
                      <span class="muted">{{ from }}</span>
                      <nx-icon name="chevron" [size]="16" />
                    }
                    <span>{{ name() }}</span>
                  </p>
                  @if (current.status === 'waiting') {
                    @if (planProblem(); as text) {
                      <nx-note kind="bad">{{ text }}</nx-note>
                    } @else if (plan(); as found) {
                      <nx-checks
                        [checks]="found.checks"
                        [configuration]="{ component: current.component.id, environment: current.environment }"
                      >
                        @if (changeCount()) {
                          <li>
                            <nx-dot status="passed" />
                            <span class="lines">
                              {{ changeCount() }} {{ changeCount() === 1 ? 'cambio' : 'cambios' }}
                            </span>
                            @if (changesUrl(); as link) {
                              <a class="button ghost" [href]="link" target="_blank" rel="noopener">
                                Ver
                              </a>
                            }
                          </li>
                        }
                      </nx-checks>
                    } @else {
                      <ul class="checks" aria-hidden="true">
                        @for (row of [1, 2, 3]; track row) {
                          <li><span class="skeleton dot"></span><span class="skeleton text"></span></li>
                        }
                      </ul>
                    }
                  } @else if (!launched() && replaced()) {
                    <p class="still-active">
                      <span class="muted">Activa</span>
                      <strong class="mono">{{ replaced() }}</strong>
                    </p>
                  }
                </div>
              } @else {
                <div class="stage-heading">
                  <h2>{{ entry.name }}</h2>
                  @if (current.url && entry.operationId !== current.sourceId) {
                    <a
                      class="icon-button"
                      [href]="current.url"
                      target="_blank"
                      rel="noopener"
                      [attr.aria-label]="'Abrir en ' + provider()"
                    >
                      <nx-icon name="external" />
                    </a>
                  }
                </div>
                @if (entry.stage && showsLog()) {
                  <nx-stage-log
                    [operationId]="entry.operationId!"
                    [stageId]="entry.stage.id"
                    [status]="entry.stage.status"
                    [url]="current.url"
                    [provider]="provider()"
                  />
                } @else if (entry.stage?.steps?.length) {
                  <ul class="list checks">
                    @for (step of entry.stage!.steps; track $index) {
                      <li>
                        <nx-dot [status]="step.status" />
                        <span class="lines" [class.muted]="step.status === 'skipped'">{{ step.name }}</span>
                        <span class="mono muted">{{ time(step) }}</span>
                      </li>
                    }
                  </ul>
                } @else if (entry.status === 'running') {
                  <span class="skeleton half-block"></span>
                } @else if (entry.status === 'failed') {
                  <nx-note kind="bad">No se ha podido lanzar</nx-note>
                }
              }
            </section>
          }
        </div>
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
            @for (row of [1, 2, 3, 4, 5, 6]; track row) {
              <span class="stage-placeholder">
                <span class="skeleton dot"></span>
                <span class="skeleton text"></span>
              </span>
            }
          </div>
          <span class="skeleton block column"></span>
        </div>
      }
      @if (operation.value(); as current) {
        <ng-container foot>
          @switch (current.status) {
            @case ('running') {
              <button
                nxNeedsConnection
                class="button grow"
                type="button"
                [disabled]="busy() || silentSince() || !current.externalId"
                (click)="cancel()"
              >
                <nx-icon [name]="busy() === 'cancel' ? 'spinner' : 'close'" [size]="18" />
                Cancelar
              </button>
            }
            @case ('waiting') {
              <button nxNeedsConnection class="button" type="button" [disabled]="busy()" (click)="reject()">
                Rechazar
              </button>
              @if (approvable() || checking()) {
                <button
                  nxNeedsConnection
                  class="button primary"
                  type="button"
                  [disabled]="busy() || checking()"
                  (click)="asking.set('approve')"
                >
                  @if (checking()) {
                    <nx-icon name="spinner" [size]="18" />
                    Comprobando
                  } @else {
                    Aprobar para PRO
                  }
                </button>
              } @else {
                <button nxNeedsConnection class="button primary" type="button" (click)="check()">
                  <nx-icon name="retry" [size]="18" />
                  Volver a comprobar
                </button>
              }
            }
            @case ('succeeded') {
              @if (current.siteUrl; as link) {
                <a class="button grow" [href]="link" target="_blank" rel="noopener">
                  <nx-icon name="external" [size]="18" />
                  Ver en {{ current.environment.toUpperCase() }}
                </a>
              }
            }
            @default {
              @if (launched() || current.status === 'failed') {
                <button nxNeedsConnection class="button primary" type="button" [disabled]="busy()" (click)="askRetry()">
                  <nx-icon [name]="busy() === 'retry' ? 'spinner' : 'retry'" [size]="18" />
                  {{ current.status === 'failed' && provider() === 'GitHub' && current.externalId ? 'Repetir fallidas' : 'Repetir' }}
                </button>
              } @else {
                <a
                  class="button grow"
                  [routerLink]="['/components', current.component.id, 'deploy']"
                  [queryParams]="{ environment: current.environment }"
                >
                  <nx-icon name="rocket" [size]="18" />
                  Desplegar en {{ current.environment.toUpperCase() }}
                </a>
              }
            }
          }
        </ng-container>
      }
    </nx-page>
    @if (asking()) {
      <nx-confirm-pro
        [from]="replaced()"
        [to]="name()"
        [busy]="busy() !== undefined"
        (confirmed)="confirmed()"
        (closed)="asking.set(undefined)"
      />
    }
  `,
})
export class OperationPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);
  private readonly session = inject(SessionStore);
  private readonly confirmation = inject(Confirmation);

  readonly id = input.required<string>();

  protected readonly operation = createLoader(() => this.read());
  protected readonly badges = badges;
  protected readonly moods = moods;
  protected readonly approvalKey = APPROVAL;
  protected readonly shortCommit = shortCommit;
  protected readonly now = signal(Date.now());
  private readonly answeredAt = signal(0);

  protected readonly back = computed(() => {
    const component = this.operation.value()?.component;
    return component && { path: `/components/${component.id}`, label: 'Componente' };
  });
  protected readonly provider = computed(
    () => providers[this.operation.value()?.component.target ?? 'server'],
  );
  protected readonly name = computed(() => {
    const operation = this.operation.value();
    return operation ? versionName(operation, operation.component.target) : '';
  });
  protected readonly replaced = computed(() => {
    const operation = this.operation.value();
    if (!operation?.replacedCommit) return undefined;
    return versionName(
      {
        version: operation.replacedVersion,
        commit: operation.replacedCommit,
        number: operation.replacedNumber,
      },
      operation.component.target,
    );
  });
  protected readonly elapsed = computed(() => {
    const operation = this.operation.value();
    if (!operation) return '';
    const waited = operation.source && operation.stages.length === 0 && !this.launched();
    const { createdAt, finishedAt } = waited && operation.source ? operation.source : operation;
    return longDuration(createdAt, finishedAt, this.now());
  });
  protected readonly timeline = computed(() => {
    const operation = this.operation.value();
    return operation ? timelineOf(operation) : [];
  });
  private readonly picked = signal<string | undefined>(undefined);
  protected readonly selected = computed(() => {
    const entries = this.timeline();
    const key = this.picked() ?? currentKey(entries);
    return entries.find((entry) => entry.key === key) ?? entries[0];
  });
  protected readonly showsLog = computed(() => {
    const stage = this.selected()?.stage;
    if (!stage) return false;
    const ended = stage.status === 'succeeded' || stage.status === 'failed';
    return ended || (stage.status === 'running' && stage.steps.length === 0);
  });
  protected readonly launched = computed(() => {
    const operation = this.operation.value();
    return Boolean(
      operation && (operation.externalId || ['running', 'succeeded'].includes(operation.status)),
    );
  });

  protected readonly silentSince = computed(() => {
    const operation = this.operation.value();
    if (operation?.status !== 'running') return undefined;
    if (this.operation.failure()) return `Sin conexión desde las ${clockTime(this.answeredAt())}`;
    return operation.staleReason
      ? `${this.provider()} no responde desde las ${clockTime(this.answeredAt())}`
      : undefined;
  });

  protected readonly plan = signal<Plan | undefined>(undefined);
  protected readonly planProblem = signal<string | undefined>(undefined);
  protected readonly checking = signal(false);
  protected readonly approvable = computed(() => !this.checking() && this.plan()?.ready);
  protected readonly changeCount = computed(() => {
    const notes = this.plan()?.changes?.notes;
    return notes ? notes.features.length + notes.fixes.length + notes.others.length : 0;
  });
  protected readonly changesUrl = computed(() => {
    const operation = this.operation.value();
    if (!operation?.replacedCommit) return undefined;
    const { repository } = operation.component;
    return `https://github.com/${repository}/compare/${operation.replacedCommit}...${operation.commit}`;
  });

  protected readonly asking = signal<Asking | undefined>(undefined);
  protected readonly busy = signal<'approve' | 'reject' | 'cancel' | 'retry' | undefined>(
    undefined,
  );
  private readonly watch = poll(
    () => this.operation.load(),
    () => (this.operation.value()?.status === 'running' ? FOLLOW_EVERY : null),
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
          this.plan.set(undefined);
          void this.operation.load();
        }
        known = id;
      });
    });
    effect(() => {
      const operation = this.operation.value();
      if (!operation) return;
      untracked(() => {
        if (operation.id !== this.id()) return;
        if (operation.component.target === 'npm') {
          const { component, id } = operation;
          void this.router.navigate(['/libraries', component.id, 'publications', id], {
            replaceUrl: true,
          });
          return;
        }
        if (operation.method === 'tag' && operation.environment === 'pro') {
          const { component, targetId } = operation;
          void this.router.navigate(['/components', component.id, 'versions', targetId], {
            replaceUrl: true,
          });
          return;
        }
        if (operation.status === 'succeeded' && operation.nextId) {
          void this.router.navigate(['/operations', operation.nextId], { replaceUrl: true });
          return;
        }
        if (operation.status === 'waiting' && !this.plan() && !this.checking()) void this.check();
        this.watch();
      });
    });
  }

  protected time(entry: { startedAt: string | null; finishedAt: string | null }) {
    return duration(entry.startedAt, entry.finishedAt, this.now());
  }

  protected pick(key: string) {
    this.picked.set(key);
  }

  protected async check() {
    const operation = this.operation.value();
    if (!operation) return;
    this.checking.set(true);
    this.planProblem.set(undefined);
    try {
      this.plan.set(
        await this.api.post<Plan>(`/components/${operation.component.id}/deployments/plan`, {
          environment: operation.environment,
          ref: operation.version ?? operation.commit,
        }),
      );
    } catch (error) {
      this.plan.set(undefined);
      if (error instanceof ApiProblem && error.code === 'signedOut') await this.session.forget();
      else this.planProblem.set(deploymentProblem(error, 'GitHub'));
    } finally {
      this.checking.set(false);
    }
  }

  protected askRetry() {
    if (this.operation.value()?.environment === 'pro') this.asking.set('retry');
    else void this.retry();
  }

  protected confirmed() {
    return this.asking() === 'approve' ? this.approve() : this.retry();
  }

  protected reject() {
    return this.act('reject', async () => {
      await this.api.post(`/operations/${this.id()}/reject`);
      await this.operation.load();
    });
  }

  protected cancel() {
    return this.act('cancel', async () => {
      await this.api.post(`/operations/${this.id()}/cancel`);
      await this.operation.load();
    });
  }

  private approve() {
    return this.act('approve', async (identity) => {
      await this.api.post(
        `/operations/${this.id()}/approve`,
        { confirmation: 'PRO' },
        { identity },
      );
      this.picked.set(undefined);
      await this.operation.load();
    });
  }

  private retry() {
    return this.act('retry', async (identity) => {
      const { operationId } = await this.api.post<{ operationId: string }>(
        `/operations/${this.id()}/retry`,
        { confirmation: 'PRO' },
        { identity },
      );
      await this.router.navigate(['/operations', operationId], { replaceUrl: true });
    });
  }

  private async act(
    name: 'approve' | 'reject' | 'cancel' | 'retry',
    action: (identity?: Identity) => Promise<void>,
  ) {
    if (this.busy()) return;
    this.busy.set(name);
    try {
      if ((await this.confirmation.launch(action)) !== cancelled) this.asking.set(undefined);
    } catch (error) {
      this.asking.set(undefined);
      this.toasts.show(deploymentProblem(error, this.provider()), 'bad');
      await this.operation.load();
      if (name === 'approve') await this.check();
    } finally {
      this.busy.set(undefined);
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
