import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { ChecksCard } from '../ci/checks-card';
import { isActive } from '../ci/ci';
import { CiStatus } from '../ci/ci-status';
import { CiWatch } from '../ci/ci-watch';
import { OtherCis } from '../ci/other-cis';
import { Api, ApiProblem } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { Toasts } from '../core/toasts';
import { version as installed } from '../core/version';
import { Dot } from '../deploy/dot';
import { poll } from '../deploy/poll';
import { reasonName } from '../schedules/run';
import { dayAndTime } from '../schedules/schedule';
import { Page } from '../shell/page';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { VersionChoice, type VersionOption } from '../ui/version-choice';
import {
  AWAITED_EVERY,
  type AwaitedNexus,
  failureText,
  hasMoved,
  isPending,
} from '../versions/awaited';
import { AwaitedCard } from '../versions/awaited-card';
import { ChangelogEntry } from '../versions/changelog-entry';
import { ConfirmVersion, databaseText, type VersionChange } from './confirm-version';
import { DeploymentCard } from './deployment-card';
import {
  type CreatedVersion,
  type Increment,
  type NextVersion,
  nexusProblem,
  type Phase,
  waitingPhases,
} from './nexus';
import { VersionNotes } from './version-notes';

const LONGEST_CREATION = 45_000;
const AWAITED = '/admin/nexus/versions/awaited';

type Kind = 'only' | 'both';

const labels: Record<Increment, string> = {
  patch: 'Arreglo',
  minor: 'Novedad',
  major: 'Grande',
};

@Component({
  providers: [CiWatch],
  imports: [
    AwaitedCard,
    ChecksCard,
    ChangelogEntry,
    CiStatus,
    ConfirmVersion,
    DeploymentCard,
    Dot,
    Icon,
    LoadError,
    Note,
    OtherCis,
    Page,
    VersionChoice,
    VersionNotes,
  ],
  template: `
    <nx-page heading="Crear versión" [back]="{ path: '/nexus', label: 'Nexus' }">
      @if (creating() === 'both') {
        <div class="narrow-stack nexus-deployment">
          <nx-deployment-card
            [from]="installed"
            [to]="version()"
            label="Desplegando"
            [phases]="creatingPhases"
          />
        </div>
      } @else if (loaded() && next.value(); as draft) {
        <div class="narrow-stack nexus-deployment">
          @if (moved()) {
            <nx-note kind="bad">master ha cambiado. No se ha creado nada</nx-note>
          } @else if (failure(); as text) {
            <nx-note kind="bad">{{ text }}</nx-note>
          }
          <div class="card version-card-wide">
            <nx-version-choice
              [options]="options()"
              [value]="increment()"
              [disabled]="!!creating() || armed()"
              (valueChange)="picked.set($event)"
            />
            <nx-version-notes [notes]="draft.notes" />
          </div>
          <nx-checks-card [ci]="ciState()" [unmet]="unmet()" [attr.aria-busy]="checking()">
            <ul class="checks">
              <li class="ci-check">
                <nx-ci-status [known]="draft.ci" [version]="version()" />
              </li>
              <li>
                <nx-dot [status]="chosen()?.free ? 'passed' : 'failed'" />
                <span class="lines">{{ version() }} {{ chosen()?.free ? 'libre' : 'ya existe' }}</span>
              </li>
              @if (chosen()?.changelog; as entry) {
                <li>
                  <nx-changelog-entry [version]="version()" [entry]="entry" />
                </li>
              }
              <li>
                <nx-dot [status]="chosen()?.compatible ? 'passed' : 'failed'" />
                <span class="lines">
                  Base de datos: {{ databaseSummary() }}
                </span>
                @if (draft.migrations) {
                  <span class="phase-status">{{ databaseText(draft.migrations) }}</span>
                }
              </li>
            </ul>
          </nx-checks-card>
          @if (armed() && awaited.value(); as waiting) {
            <nx-awaited-card
              [text]="waiting.version + (waiting.deploy ? ' se crea y despliega' : ' se crea') + ' al pasar la CI'"
              [detail]="'Programada a mano · ' + dayAndTime(waiting.createdAt)"
              [action]="waiting.deploy ? 'No desplegar' : 'No crear'"
              [busy]="cancelling() || waiting.status === 'creating'"
              (cancelled)="cancel()"
            />
          } @else {
          <div class="actions stacking">
            @if (moved()) {
              <button class="button primary" type="button" [disabled]="checking()" (click)="check()">
                <nx-icon [name]="checking() ? 'spinner' : 'reload'" [size]="18" />
                Volver a comprobar
              </button>
            } @else if (waitsForCi()) {
              <button
                class="button primary"
                type="button"
                [disabled]="!!programming()"
                (click)="confirming.set('ci')"
              >
                <nx-icon [name]="programming() === 'both' ? 'spinner' : 'clock'" [size]="18" />
                {{ programming() === 'both' ? 'Programando' : 'Crear y desplegar al pasar la CI' }}
              </button>
              <button
                class="button"
                type="button"
                [disabled]="!!programming()"
                (click)="program('only')"
              >
                <nx-icon [name]="programming() === 'only' ? 'spinner' : 'clock'" [size]="18" />
                {{ programming() === 'only' ? 'Programando' : 'Solo crear al pasar la CI' }}
              </button>
            } @else {
              <button
                class="button primary"
                type="button"
                [disabled]="!ready()"
                (click)="confirming.set('now')"
              >
                <nx-icon name="rocket" [size]="18" />
                Crear y desplegar
              </button>
              <button class="button" type="button" [disabled]="!ready()" (click)="create()">
                <nx-icon [name]="creating() ? 'spinner' : 'tag'" [size]="18" />
                {{ creating() ? 'Creando' : 'Solo crear' }}
              </button>
            }
          </div>
          }
          @if (draft.ci !== 'passed') {
            <nx-other-cis />
          }
        </div>
      } @else if (next.failure()) {
        <nx-load-error (retry)="next.load()" />
      } @else {
        <div class="narrow-stack" role="status" aria-label="Comprobando">
          <span class="skeleton block"></span>
          <span class="skeleton half-block"></span>
        </div>
      }
    </nx-page>
    @if (confirming(); as when) {
      <nx-confirm-version
        [from]="installed"
        [change]="change()"
        (confirmed)="when === 'ci' ? program('both') : createAndDeploy()"
        (closed)="confirming.set(undefined)"
      />
    }
  `,
})
export class CreatePage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);
  private readonly ci = inject(CiWatch);
  private readonly confirmation = inject(Confirmation);

  protected readonly installed = installed;
  protected readonly databaseText = databaseText;
  protected readonly dayAndTime = (moment: string) => dayAndTime(moment);
  protected readonly creatingPhases: Phase[] = [
    { name: 'create', status: 'running' },
    ...waitingPhases,
  ];

  protected readonly picked = signal<Increment | undefined>(undefined);
  protected readonly confirming = signal<'now' | 'ci' | undefined>(undefined);
  protected readonly programming = signal<Kind | undefined>(undefined);
  protected readonly cancelling = signal(false);
  protected readonly creating = signal<Kind | undefined>(undefined);
  private readonly changed = signal(false);
  protected readonly moved = computed(() => this.changed() || hasMoved(this.awaited.value()));
  protected readonly checking = signal(false);

  protected readonly next = createLoader(() =>
    this.api.get<NextVersion>('/admin/nexus/versions/next'),
  );
  protected readonly awaited = createLoader(() => this.api.get<AwaitedNexus | null>(AWAITED));
  protected readonly loaded = computed(
    () => this.awaited.value() !== undefined || !!this.awaited.failure(),
  );
  protected readonly armed = computed(() => isPending(this.awaited.value()));
  protected readonly options = computed<VersionOption<Increment>[]>(() =>
    (this.next.value()?.versions ?? []).map(({ increment, version }) => ({
      value: increment,
      label: labels[increment],
      version,
    })),
  );
  protected readonly increment = computed(
    () => this.waiting() ?? this.picked() ?? this.suggested(),
  );
  protected readonly chosen = computed(() =>
    this.next.value()?.versions.find(({ increment }) => increment === this.increment()),
  );
  protected readonly version = computed(() => this.chosen()?.version ?? '');
  /** One that is repeated goes on after having failed. */
  protected readonly ciState = computed(() => {
    const known = this.next.value()?.ci;
    const run = this.ci.current();
    return known === 'failed' && run && isActive(run) ? 'running' : known;
  });
  protected readonly unmet = computed(() => {
    const { free, compatible } = this.chosen() ?? {};
    return [free, compatible].filter((passed) => !passed).length;
  });
  private readonly possible = computed(
    () => !this.creating() && !this.checking() && this.unmet() === 0,
  );
  protected readonly ready = computed(() => this.possible() && this.next.value()?.ci === 'passed');
  protected readonly waitsForCi = computed(
    () => this.possible() && this.ciState() === 'running' && (this.ci.loaded() || this.ci.failed()),
  );
  protected readonly failure = computed(() => {
    const awaited = this.awaited.value();
    const { commit = '' } = this.next.value() ?? {};
    return failureText(awaited, awaited?.version ?? '', { commit, ci: this.ciState() });
  });
  protected readonly databaseSummary = computed(() => {
    const { migrations = 0, versions = [] } = this.next.value() ?? {};
    if (migrations === 0) return 'no cambia';
    return versions.every(({ compatible }) => compatible) ? 'solo añade' : 'quita datos';
  });
  protected readonly change = computed<VersionChange>(() => ({
    action: 'Crear y desplegar',
    version: this.version(),
    migrations: this.next.value()?.migrations ?? 0,
    reversible: this.version().split('.')[0] === installed.split('.')[0],
    waits: this.confirming() === 'ci',
  }));
  private readonly watch = poll(
    () => this.look(),
    () => (this.armed() ? AWAITED_EVERY : null),
  );

  constructor() {
    effect(() => {
      const commit = this.next.value()?.commit;
      if (commit) untracked(() => this.follow(commit));
    });
    effect(() => {
      if (this.armed()) untracked(() => this.watch());
    });
  }

  private follow(commit: string) {
    void this.ci.follow(
      '/admin/nexus/ci',
      commit,
      (run) => {
        const known = this.next.value()?.ci ?? 'none';
        if (!run) return known === 'passed' || known === 'failed';
        if (isActive(run)) return true;
        return known === (run.status === 'passed' ? 'passed' : 'failed');
      },
      () => this.next.load(),
    );
  }

  protected async check() {
    this.checking.set(true);
    if (hasMoved(this.awaited.value())) await this.forget().catch(() => {});
    await Promise.all([this.next.load(), this.awaited.load()]);
    this.checking.set(false);
    this.changed.set(false);
  }

  /** Leaves what has been chosen for when the CI passes, although nobody is here by then. */
  protected async program(kind: Kind) {
    this.confirming.set(undefined);
    this.programming.set(kind);
    const { commit } = this.next.value() ?? {};
    const body = { version: this.version(), commit, deploy: kind === 'both' };
    try {
      const awaited = await this.confirmation.launch((identity) =>
        this.api.post<AwaitedNexus>(AWAITED, body, { identity }),
      );
      if (awaited !== cancelled) this.awaited.set(awaited);
    } catch (error) {
      if (error instanceof ApiProblem && error.code === 'repositoryChanged') this.changed.set(true);
      else this.toasts.show(`${nexusProblem(error)}. No se ha programado`, 'bad');
    }
    this.programming.set(undefined);
  }

  protected async cancel() {
    this.cancelling.set(true);
    try {
      await this.forget();
    } catch (error) {
      this.toasts.show(nexusProblem(error), 'bad');
    }
    await this.awaited.load();
    this.cancelling.set(false);
  }

  private forget() {
    return this.confirmation.guard(() => this.api.delete(AWAITED));
  }

  /** Whoever stays sees it happen, as if they had pressed the button. */
  private async look() {
    await this.awaited.load();
    const awaited = this.awaited.value();
    if (!awaited || isPending(awaited)) return;
    if (awaited.status === 'failed') return this.next.load();
    const { version, deploymentId, reason } = awaited;
    await this.arrive(version, deploymentId, reason && reasonName(reason));
  }

  protected async create() {
    const made = await this.make('only');
    if (made) await this.show(made.version);
  }

  protected async createAndDeploy() {
    this.confirming.set(undefined);
    const made = await this.make('both');
    if (!made) return;
    const { version, deployment, problem } = made;
    const error = problem && new ApiProblem(problem.code, problem.details);
    await this.arrive(version, deployment?.id, nexusProblem(error));
  }

  private async arrive(version: string, deployment?: string | null, problem?: string | null) {
    if (deployment) {
      await this.router.navigate(['/nexus/deployments', deployment], {
        queryParams: { created: true },
        replaceUrl: true,
      });
      return;
    }
    await this.show(version);
    if (problem) this.toasts.show(`${version} creada, sin desplegar. ${problem}`, 'bad');
  }

  private async make(kind: Kind) {
    const { commit } = this.next.value() ?? {};
    const version = this.version();
    this.creating.set(kind);
    try {
      const made = await this.confirmation.launch((identity) =>
        this.api.post<CreatedVersion>(
          '/admin/nexus/versions',
          { version, commit, deploy: kind === 'both' },
          { identity, timeout: LONGEST_CREATION },
        ),
      );
      if (made !== cancelled) return made;
    } catch (error) {
      if (error instanceof ApiProblem && error.code === 'repositoryChanged') this.changed.set(true);
      else {
        this.toasts.show(nexusProblem(error), 'bad');
        await this.check();
      }
    }
    this.creating.set(undefined);
    return undefined;
  }

  private show(version: string) {
    return this.router.navigate(['/nexus'], {
      queryParams: { done: 'created', version },
      replaceUrl: true,
    });
  }

  private waiting() {
    const { value } = this.awaited;
    const { versions = [] } = this.next.value() ?? {};
    return this.armed()
      ? versions.find(({ version }) => version === value()?.version)?.increment
      : undefined;
  }

  private suggested(): Increment {
    const { notes, versions = [] } = this.next.value() ?? {};
    if (!versions.every(({ compatible }) => compatible)) return 'major';
    return notes?.features.length ? 'minor' : 'patch';
  }
}
