import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Api, ApiProblem } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { SessionStore } from '../core/session';
import { Toasts } from '../core/toasts';
import { Page } from '../shell/page';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { NeedsConnection } from '../ui/needs-connection';
import { Note } from '../ui/note';
import { Segments } from '../ui/segments';
import { SelectField } from '../ui/select-field';
import { TargetIcon } from '../ui/target-icon';
import { Checks } from './checks';
import { ConfirmPro } from './confirm-pro';
import type {
  Activity,
  Candidate,
  Check,
  ComponentDetails,
  EnvironmentName,
  Plan,
} from './deployment';
import { poll } from './poll';
import { deploymentProblem, environmentLabel, shortCommit, versionName } from './wording';

const RECHECK_EVERY = 15_000;

@Component({
  imports: [
    NeedsConnection,
    Checks,
    ConfirmPro,
    Field,
    Icon,
    LoadError,
    Note,
    Page,
    RouterLink,
    Segments,
    SelectField,
    TargetIcon,
  ],
  template: `
    <nx-page heading="Desplegar" [back]="back()" [task]="true">
      @if (component.failure() && !component.value()) {
        <nx-load-error (retry)="component.load()" />
      } @else {
        <div class="component-row phone-only">
          @if (component.value(); as details) {
            <nx-target-icon [target]="details.target" />
            <strong>{{ details.name }}</strong>
          } @else {
            <span class="skeleton tile"></span>
            <span class="skeleton text"></span>
          }
        </div>
        @if (missingWorkflow() || (versions()?.length === 0 && !problem())) {
          @if (environments().length > 1) {
            <nx-segments
              class="environment-choice"
              label="Entorno"
              [options]="environments()"
              [value]="name()"
              (valueChange)="choose($event)"
            />
          }
          <div class="empty">
            @if (missingWorkflow()) {
              <span class="emblem accent"><nx-icon name="git" [size]="32" /></span>
              <h2>Sin workflow de {{ name().toUpperCase() }}</h2>
              <a class="button primary" [routerLink]="['/components', id(), 'settings']">
                <nx-icon name="plus" [size]="18" />
                Añadir workflow
              </a>
            } @else {
              <span class="emblem accent"><nx-icon name="package" [size]="32" /></span>
              <h2>Sin versiones</h2>
              @if (name() === 'pro' && environments().length > 1) {
                <button class="button primary" type="button" (click)="choose('pre')">
                  <nx-icon name="rocket" [size]="18" />
                  Compilar una versión
                </button>
              }
            }
          </div>
        } @else {
          @if (problem(); as text) {
            <nx-note kind="bad">{{ text }}</nx-note>
          } @else if (busyWith(); as other) {
            <nx-note kind="run">
              {{ other.name }} se está desplegando
              <a action class="button" [routerLink]="['/operations', other.id]">Ver</a>
            </nx-note>
          }
          <div class="columns">
            <form class="column deploy-form" (submit)="$event.preventDefault(); launch()">
              @if (environments().length > 1) {
                <nx-segments
                  label="Entorno"
                  [options]="environments()"
                  [value]="name()"
                  (valueChange)="choose($event)"
                />
              }
              @if (versions()) {
                <nx-select-field
                  label="Versión"
                  [options]="options()"
                  [value]="ref()"
                  (valueChange)="select($event)"
                />
              } @else if (!problem()) {
                <span class="skeleton control"></span>
              }
              @if (current(); as version) {
                <p class="now"><span class="muted">Ahora</span> <span class="mono">{{ version }}</span></p>
              }
              <div class="wide-block">
                @if (recheckable()) {
                  <button nxNeedsConnection class="button primary wide" type="button" (click)="retry()">
                    <nx-icon name="retry" [size]="18" />
                    Volver a comprobar
                  </button>
                } @else {
                  @if (name() === 'pro') {
                    <nx-field label="Escribe PRO" [mono]="true" [(value)]="typed" [disabled]="!ready()" />
                  }
                  <button
                    nxNeedsConnection
                    class="button primary wide"
                    type="submit"
                    [disabled]="!ready() || launching() || (name() === 'pro' && typed().trim() !== 'PRO')"
                  >
                    <nx-icon [name]="checking() || launching() ? 'spinner' : 'rocket'" [size]="18" />
                    {{ checking() ? 'Comprobando' : launching() ? 'Lanzando' : label() }}
                  </button>
                }
              </div>
            </form>
            <section class="column" [attr.aria-busy]="checking()">
              <h2>Comprobaciones</h2>
              @if (checks(); as list) {
                <nx-checks
                  [checks]="list"
                  [framed]="true"
                  [ciUrl]="ciUrl()"
                  [preLink]="'/components/' + id() + '/deploy'"
                  [configuration]="{ component: id(), environment: name() }"
                />
              } @else {
                <ul class="list checks" aria-hidden="true">
                  @for (row of [1, 2, 3]; track row) {
                    <li><span class="skeleton dot"></span><span class="skeleton text"></span></li>
                  }
                </ul>
              }
            </section>
          </div>
        }
      }
      @if (component.value() && !missingWorkflow() && versions()?.length !== 0) {
        <ng-container foot>
          @if (recheckable()) {
            <button nxNeedsConnection class="button primary phone-only" type="button" (click)="retry()">
              <nx-icon name="retry" [size]="18" />
              Volver a comprobar
            </button>
          } @else {
            <button
              nxNeedsConnection
              class="button primary phone-only"
              type="button"
              [disabled]="!ready() || launching()"
              (click)="name() === 'pro' ? confirming.set(true) : launch()"
            >
              <nx-icon [name]="checking() || launching() ? 'spinner' : 'rocket'" [size]="18" />
              {{ checking() ? 'Comprobando' : launching() ? 'Lanzando' : label() }}
            </button>
          }
        </ng-container>
      }
    </nx-page>
    @if (confirming()) {
      <nx-confirm-pro
        [from]="current()"
        [to]="chosenName()"
        [busy]="launching()"
        (confirmed)="launch()"
        (closed)="confirming.set(false)"
      />
    }
  `,
})
export class DeployPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);
  private readonly session = inject(SessionStore);
  private readonly confirmation = inject(Confirmation);

  readonly id = input.required<string>();
  readonly environment = input<string>();

  protected readonly component = createLoader(() =>
    this.api.get<ComponentDetails>(`/components/${this.id()}`),
  );
  protected readonly name = computed<EnvironmentName>(() => {
    const names = this.component.value()?.environments.map(({ name }) => name);
    const asked = this.environment() === 'pro' ? 'pro' : 'pre';
    return !names || names.includes(asked) ? asked : (names[0] ?? asked);
  });
  protected readonly environments = computed(() =>
    (this.component.value()?.environments ?? []).map(({ name }) => ({
      value: name,
      label: environmentLabel(name),
    })),
  );
  protected readonly details = computed(() =>
    this.component.value()?.environments.find(({ name }) => name === this.name()),
  );
  protected readonly back = computed(() => ({
    path: `/components/${this.id()}`,
    label: this.component.value()?.name ?? 'Componente',
  }));
  protected readonly current = computed(() => {
    const deployed = this.details()?.deployed;
    return deployed ? versionName(deployed, this.component.value()?.target) : undefined;
  });

  protected readonly versions = signal<Candidate[] | undefined>(undefined);
  protected readonly ref = signal('');
  protected readonly options = computed(() =>
    (this.versions() ?? []).map(({ ref, version, commit, title }) => ({
      value: ref,
      label: version ? `${version} · ${shortCommit(commit)}` : `${shortCommit(commit)} · ${title}`,
    })),
  );
  protected readonly chosen = computed(() =>
    this.versions()?.find((candidate) => candidate.ref === this.ref()),
  );
  protected readonly chosenName = computed(() => {
    const chosen = this.chosen();
    return chosen ? versionName(chosen) : '';
  });

  protected readonly plan = signal<Plan | undefined>(undefined);
  protected readonly checking = signal(true);
  private readonly failure = signal<unknown>(undefined);
  private readonly running = signal<Activity['operations'][number] | undefined>(undefined);
  protected readonly busyWith = computed(() => {
    const operation = this.running();
    return (
      operation && {
        id: operation.id,
        name: versionName(operation, this.component.value()?.target),
      }
    );
  });
  protected readonly missingWorkflow = computed(() => {
    const failure = this.failure();
    return (
      failure instanceof ApiProblem &&
      failure.code === 'notSupported' &&
      failure.details.reason === 'workflow'
    );
  });
  protected readonly checks = computed<Check[] | undefined>(() => {
    const plan = this.plan();
    if (plan) return plan.checks;
    if (!this.failure()) return undefined;
    const byWorkflow = ['server', 'mobile'].includes(this.component.value()?.target ?? '');
    const names = [
      'ci' as const,
      ...(byWorkflow ? ['version' as const] : []),
      ...(this.component.value()?.target === 'server' ? ['server' as const] : []),
    ];
    return names.map((name) => ({ name, status: 'unknown', blocking: true }));
  });
  protected readonly problem = computed(() => {
    const failure = this.failure();
    if (failure) return deploymentProblem(failure, 'GitHub');
    const unknown = this.plan()?.checks.some(
      ({ status, blocking }) => blocking && status === 'unknown',
    );
    return unknown ? 'GitHub no responde' : undefined;
  });
  /** What is missing is added in another page, or by somebody else meanwhile. */
  private readonly waits = computed(
    () =>
      this.plan()?.checks.every(
        ({ name, status, blocking }) =>
          !blocking || status === 'passed' || status === 'running' || name === 'configuration',
      ) && !this.plan()?.ready,
  );
  protected readonly recheckable = computed(
    () => !this.checking() && !this.busyWith() && !this.plan()?.ready && !this.waits(),
  );
  protected readonly ready = computed(
    () => !this.checking() && !this.busyWith() && Boolean(this.plan()?.ready),
  );
  protected readonly ciUrl = computed(() => {
    const { repository } = this.component.value() ?? {};
    const commit = this.plan()?.candidate.commit;
    return commit ? `https://github.com/${repository}/commit/${commit}/checks` : undefined;
  });

  protected readonly label = computed(() => `Desplegar en ${environmentLabel(this.name())}`);
  protected readonly typed = signal('');
  protected readonly confirming = signal(false);
  protected readonly launching = signal(false);
  private request = 0;
  private readonly watch = poll(
    () => this.recheck(),
    () => (this.busyWith() || this.waits() ? RECHECK_EVERY : null),
  );

  constructor() {
    effect(() => {
      const component = this.component.value();
      const name = this.name();
      if (component) untracked(() => void this.open(name));
    });
  }

  protected choose(name: EnvironmentName) {
    void this.router.navigate([], { queryParams: { environment: name }, replaceUrl: true });
  }

  protected select(ref: string) {
    this.ref.set(ref);
    void this.check();
  }

  protected retry() {
    return this.versions() ? this.check() : this.open(this.name());
  }

  protected async launch() {
    if (this.launching()) return;
    this.launching.set(true);
    const environment = this.name();
    try {
      const started = await this.confirmation.launch((identity) =>
        this.api.post<{ operationId: string }>(
          `/components/${this.id()}/deployments`,
          {
            environment,
            ref: this.ref(),
            ...(environment === 'pro' && { confirmation: 'PRO' }),
          },
          { identity },
        ),
      );
      if (started !== cancelled) await this.router.navigate(['/operations', started.operationId]);
    } catch (error) {
      this.confirming.set(false);
      this.toasts.show(deploymentProblem(error, this.provider()), 'bad');
      await this.check();
    } finally {
      this.launching.set(false);
    }
  }

  private provider() {
    const target = this.component.value()?.target;
    return target === 'vercel' ? 'Vercel' : target === 'render' ? 'Render' : 'GitHub';
  }

  private async open(environment: EnvironmentName) {
    const request = ++this.request;
    this.versions.set(undefined);
    this.plan.set(undefined);
    this.failure.set(undefined);
    this.typed.set('');
    this.checking.set(true);
    try {
      const versions = await this.api.get<Candidate[]>(
        `/components/${this.id()}/deployments/versions?environment=${environment}`,
      );
      if (request !== this.request) return;
      const available = this.details()?.available;
      const newest =
        versions.find(
          ({ version, commit }) =>
            (version && version === available?.version) || commit === available?.commit,
        ) ?? versions[0];
      this.ref.set(newest?.ref ?? '');
      this.versions.set(versions);
      if (newest) await this.check();
      else this.checking.set(false);
    } catch (error) {
      if (request === this.request) await this.fail(error);
    }
  }

  private async check() {
    this.plan.set(undefined);
    this.failure.set(undefined);
    this.checking.set(true);
    await this.recheck();
  }

  private async recheck() {
    const request = ++this.request;
    try {
      const [plan, activity] = await Promise.all([
        this.api.post<Plan>(`/components/${this.id()}/deployments/plan`, {
          environment: this.name(),
          ref: this.ref(),
        }),
        this.api.get<Activity>(`/components/${this.id()}/operations`),
      ]);
      if (request !== this.request) return;
      this.plan.set(plan);
      this.failure.set(undefined);
      this.running.set(
        activity.operations.find(
          ({ status, environment }) => status === 'running' && environment === this.name(),
        ),
      );
      this.checking.set(false);
      this.watch();
    } catch (error) {
      if (request === this.request) await this.fail(error);
    }
  }

  private async fail(error: unknown) {
    if (error instanceof ApiProblem && error.code === 'signedOut') return this.session.forget();
    this.plan.set(undefined);
    this.failure.set(error);
    this.checking.set(false);
  }
}
