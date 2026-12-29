import { Component, computed, inject, input, output, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Api, ApiProblem } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { SessionStore } from '../core/session';
import { Toasts } from '../core/toasts';
import { Badge } from '../ui/badge';
import { Dialog } from '../ui/dialog';
import { EnvironmentTag } from '../ui/environment-tag';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { NeedsConnection } from '../ui/needs-connection';
import { Note } from '../ui/note';
import { Checks } from './checks';
import {
  type ComponentDetails,
  type DeploymentRequest,
  type Operation,
  type Plan,
  providers,
} from './deployment';
import { Dot } from './dot';
import { poll } from './poll';
import { deploymentProblem, environmentLabel, inSentence, stageName, versionName } from './wording';

const FOLLOW_EVERY = 2_500;
const SHOWN_CHANGES = 6;

export type Release = {
  request: DeploymentRequest;
  /** How the version is called; by default, the name Nexus gives to its commit or tag. */
  name?: string;
  purpose: 'return' | 'build' | 'deploy' | 'promote';
};

const actions = {
  return: { action: 'Volver a esta versión', doing: 'Volviendo a' },
  build: { action: 'Compilar y desplegar', doing: 'Desplegando' },
  deploy: { action: 'Desplegar', doing: 'Desplegando en' },
  promote: { action: 'Pasar a PRO', doing: 'Pasando a' },
} as const;

@Component({
  selector: 'nx-release-sheet',
  imports: [NeedsConnection, Badge, Checks, Dialog, Dot, EnvironmentTag, Field, Icon, Note],
  template: `
    <nx-dialog [label]="heading()" (closed)="leave()">
      <form (submit)="$event.preventDefault(); launch()">
        <div class="identity-row">
          <h2 class="lines">{{ heading() }}</h2>
          <nx-environment-tag [name]="environment()" />
        </div>
        <p class="from-to mono">
          @if (current(); as from) {
            <span class="muted">{{ from }}</span>
            <nx-icon name="chevron" [size]="16" />
          }
          @if (name()) {
            <strong>{{ name() }}</strong>
          } @else {
            <span class="skeleton text"></span>
          }
        </p>
        @if (refused()) {
          <nx-note kind="bad">Vercel no permite la vuelta instantánea</nx-note>
          <p class="still-active">
            <span class="muted">Activa</span>
            <strong class="mono">{{ current() }}</strong>
          </p>
          <div class="actions">
            <button class="button" type="button" (click)="leave()">Cancelar</button>
            <button class="button primary grow" type="button" (click)="compile()">
              Compilar y desplegar
            </button>
          </div>
        } @else if (failed(); as text) {
          <nx-note kind="bad">{{ text }}</nx-note>
          @if (current(); as active) {
            <p class="identity-row">
              <nx-badge kind="ok">Activa</nx-badge>
              <strong class="mono">{{ active }}</strong>
            </p>
          }
          <div class="actions">
            <button class="button" type="button" (click)="openLog()">Ver registro</button>
            <button nxNeedsConnection class="button primary grow" type="button" (click)="prepare()">
              <nx-icon name="retry" [size]="18" />
              Reintentar
            </button>
          </div>
        } @else if (operation(); as running) {
          <div
            class="stage-bar"
            role="progressbar"
            [attr.aria-label]="heading()"
            [attr.aria-valuenow]="stagesDone()"
            [attr.aria-valuemax]="stages().length || 1"
          >
            @for (stage of stages(); track stage.id) {
              <i [class]="stage.status"></i>
            } @empty {
              <i class="running"></i>
            }
            <span class="muted">{{ stagesDone() }} de {{ stages().length || 1 }}</span>
          </div>
          @if (silent(); as text) {
            <nx-note kind="wait">{{ text }}</nx-note>
          }
          <ul class="checks">
            @for (stage of stages(); track stage.id) {
              <li>
                <nx-dot [status]="stage.status" />
                <span class="lines">{{ stageName(stage.name) }}</span>
              </li>
            } @empty {
              <li>
                <nx-dot status="running" />
                <span class="lines">Lanzar workflow</span>
              </li>
            }
          </ul>
          <button class="button wide" type="button" (click)="openLog()">Ver registro</button>
        } @else {
          @if (problem(); as text) {
            <nx-note kind="bad">{{ text }}</nx-note>
          }
          @if (plan(); as found) {
            @if (changes(); as list) {
              <div class="delta">
                <h3 class="muted">{{ list.label }}</h3>
                <ul>
                  @for (change of list.shown; track change.commit) {
                    <li [class]="list.kind">
                      <nx-icon [name]="list.icon" [size]="18" [weight]="2.25" />
                      <span>{{ change.title }}</span>
                    </li>
                  }
                </ul>
                @if (list.more) {
                  <span class="muted">{{ list.more }} más</span>
                }
              </div>
            }
            @if (found.checks.length > 0) {
              <nx-checks
                [checks]="found.checks"
                [configuration]="{ component: component().id, environment: environment() }"
              />
            }
            @if (keepsDatabase()) {
              <nx-note kind="wait" icon="warning">La base de datos no cambia</nx-note>
            }
            @if (environment() === 'pro' && found.ready) {
              <nx-field label="Escribe PRO" [mono]="true" [focused]="true" [(value)]="typed" />
            }
          } @else if (!problem()) {
            <span class="skeleton half-block" aria-label="Cargando"></span>
          }
          <div class="actions">
            <button class="button" type="button" (click)="leave()">Cancelar</button>
            @if (problem() || (plan() && !plan()!.ready)) {
              <button nxNeedsConnection class="button primary grow" type="button" (click)="prepare()">
                <nx-icon name="retry" [size]="18" />
                Volver a comprobar
              </button>
            } @else {
              <button nxNeedsConnection class="button primary grow" type="submit" [disabled]="!allowed() || launching()">
                @if (launching()) {
                  <nx-icon name="spinner" [size]="18" />
                  Lanzando
                } @else {
                  {{ action() }}
                }
              </button>
            }
          </div>
        }
      </form>
    </nx-dialog>
  `,
})
export class ReleaseSheet {
  private readonly api = inject(Api);
  private readonly session = inject(SessionStore);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);
  private readonly confirmation = inject(Confirmation);

  readonly component = input.required<ComponentDetails>();
  readonly release = input.required<Release>();
  /** With the operation it was following, for its page to do it from then on. */
  readonly closed = output<string | undefined>();
  readonly finished = output<void>();

  private readonly rebuild = signal(false);
  protected readonly purpose = computed(() => (this.rebuild() ? 'build' : this.release().purpose));
  protected readonly environment = computed(() => this.release().request.environment);
  protected readonly plan = signal<Plan | undefined>(undefined);
  protected readonly problem = signal<string | undefined>(undefined);
  protected readonly refused = signal(false);
  protected readonly typed = signal('');
  protected readonly launching = signal(false);
  protected readonly operation = signal<Operation | undefined>(undefined);
  protected readonly stageName = stageName;

  protected readonly name = computed(() => {
    const candidate = this.plan()?.candidate;
    return (
      this.release().name ?? (candidate ? versionName(candidate, this.component().target) : '')
    );
  });
  protected readonly current = computed(() => {
    const deployed = this.component().environments.find(
      ({ name }) => name === this.environment(),
    )?.deployed;
    return deployed ? versionName(deployed, this.component().target) : undefined;
  });
  protected readonly heading = computed(() => {
    const running = this.operation()?.status === 'running';
    const where = environmentLabel(this.environment());
    const { doing } = actions[this.purpose()];
    switch (this.purpose()) {
      case 'return':
        return `${running ? doing : 'Volver a'} ${inSentence(this.name())}`;
      case 'build':
        return `${running ? doing : 'Desplegar'} ${inSentence(this.name())}`;
      default:
        return `${running ? doing : this.purpose() === 'promote' ? 'Pasar a' : 'Desplegar en'} ${where}`;
    }
  });
  protected readonly action = computed(() => actions[this.purpose()].action);
  protected readonly changes = computed(() => {
    const { direction, notes } = this.plan()?.changes ?? {};
    if (!notes) return undefined;
    const main = [...notes.features, ...notes.fixes];
    const all = main.length > 0 ? main : notes.others;
    if (all.length === 0) return undefined;
    return {
      label: direction === 'removed' ? 'Se quita' : 'Se añade',
      icon: direction === 'removed' ? ('minus' as const) : ('plus' as const),
      kind: direction === 'removed' ? 'bad' : 'ok',
      shown: all.slice(0, SHOWN_CHANGES),
      more: Math.max(0, all.length - SHOWN_CHANGES),
    };
  });
  protected readonly keepsDatabase = computed(
    () => this.component().target === 'server' && this.purpose() === 'return',
  );
  protected readonly allowed = computed(
    () => this.plan()?.ready && (this.environment() === 'pre' || this.typed().trim() === 'PRO'),
  );
  protected readonly followed = computed(() =>
    this.operation()?.status === 'running' ? this.operation()?.id : undefined,
  );
  protected readonly stages = computed(() => this.operation()?.stages ?? []);
  protected readonly stagesDone = computed(
    () => this.stages().filter(({ status }) => status === 'succeeded').length,
  );
  protected readonly silent = computed(() =>
    this.operation()?.staleReason ? `${this.provider()} no responde` : undefined,
  );
  protected readonly failed = computed(() => {
    const status = this.operation()?.status;
    if (status === 'cancelled') return `${this.name()}: despliegue cancelado`;
    if (status !== 'failed') return undefined;
    const stage = this.stages().find((candidate) => candidate.status === 'failed');
    return `${this.name()} no ${stage?.id === 'build' ? 'compila' : 'arranca'}`;
  });
  private readonly provider = computed(() => providers[this.component().target]);
  private readonly watch = poll(
    () => this.follow(),
    () => (this.operation()?.status === 'running' ? FOLLOW_EVERY : null),
  );

  constructor() {
    void Promise.resolve().then(() => this.prepare());
  }

  protected async prepare() {
    this.problem.set(undefined);
    this.plan.set(undefined);
    this.operation.set(undefined);
    try {
      this.plan.set(await this.api.post<Plan>(`${this.path()}/plan`, this.request()));
    } catch (error) {
      await this.report(error);
    }
  }

  protected async launch() {
    if (this.launching() || !this.allowed()) return;
    this.launching.set(true);
    this.problem.set(undefined);
    try {
      const started = await this.confirmation.launch((identity) =>
        this.api.post<{ operationId: string }>(
          this.path(),
          {
            ...this.request(),
            ...(this.environment() === 'pro' && { confirmation: 'PRO' }),
          },
          { identity },
        ),
      );
      if (started === cancelled) return;
      this.operation.set(await this.api.get<Operation>(`/operations/${started.operationId}`));
      this.settle();
      if (this.leaving) this.leave();
    } catch (error) {
      if (error instanceof ApiProblem && error.details.reason === 'plan') this.refused.set(true);
      else await this.report(error);
    } finally {
      this.launching.set(false);
      this.leaving = false;
    }
  }

  /** While it is being launched there is nothing to follow yet, so the sheet waits for it. */
  protected leave() {
    if (this.launching() && !this.operation()) this.leaving = true;
    else this.closed.emit(this.followed());
  }

  protected compile() {
    this.refused.set(false);
    this.rebuild.set(true);
    this.typed.set('');
    void this.prepare();
  }

  protected openLog() {
    const operation = this.operation();
    if (operation) void this.router.navigate(['/operations', operation.id]);
  }

  private leaving = false;
  private readonly path = () => `/components/${this.component().id}/deployments`;

  private request(): DeploymentRequest {
    return { ...this.release().request, ...(this.rebuild() && { rebuild: true }) };
  }

  private async follow() {
    const id = this.operation()?.id;
    if (!id) return;
    try {
      this.operation.set(await this.api.get<Operation>(`/operations/${id}`));
      this.settle();
    } catch (error) {
      if (error instanceof ApiProblem && error.code === 'signedOut') await this.session.forget();
    }
  }

  private settle() {
    if (this.operation()?.status !== 'succeeded') {
      this.watch();
      return;
    }
    const where = environmentLabel(this.environment());
    this.toasts.show(
      this.purpose() === 'return'
        ? `${where} vuelve a ${inSentence(this.name())}`
        : `${this.name()} en ${where}`,
    );
    this.finished.emit();
  }

  private async report(error: unknown) {
    if (error instanceof ApiProblem && error.code === 'signedOut') await this.session.forget();
    else this.problem.set(deploymentProblem(error, this.provider()));
  }
}
