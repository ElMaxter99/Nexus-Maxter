import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { isActive } from '../ci/ci';
import { CiStatus } from '../ci/ci-status';
import { CiWatch } from '../ci/ci-watch';
import { OtherCis } from '../ci/other-cis';
import { Api, ApiProblem } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { Toasts } from '../core/toasts';
import { version as installed } from '../core/version';
import { Dot } from '../deploy/dot';
import { Page } from '../shell/page';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { VersionChoice, type VersionOption } from '../ui/version-choice';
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

const labels: Record<Increment, string> = {
  patch: 'Arreglo',
  minor: 'Novedad',
  major: 'Grande',
};

@Component({
  providers: [CiWatch],
  imports: [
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
      } @else if (next.value(); as draft) {
        <div class="narrow-stack nexus-deployment">
          @if (moved()) {
            <nx-note kind="bad">master ha cambiado. No se ha creado nada</nx-note>
          }
          <div class="card version-card-wide">
            <nx-version-choice
              [options]="options()"
              [value]="increment()"
              [disabled]="!!creating()"
              (valueChange)="picked.set($event)"
            />
            <nx-version-notes [notes]="draft.notes" />
          </div>
          <section class="card version-card-wide" [attr.aria-busy]="checking()">
            <h2>Comprobaciones</h2>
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
          </section>
          <div class="actions stacking">
            @if (moved()) {
              <button class="button primary" type="button" [disabled]="checking()" (click)="check()">
                <nx-icon [name]="checking() ? 'spinner' : 'reload'" [size]="18" />
                Volver a comprobar
              </button>
            } @else {
              <button
                class="button primary"
                type="button"
                [disabled]="!ready()"
                (click)="confirming.set(true)"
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
    @if (confirming()) {
      <nx-confirm-version
        [from]="installed"
        [change]="change()"
        (confirmed)="createAndDeploy()"
        (closed)="confirming.set(false)"
      />
    }
  `,
})
export class CreatePage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);
  private readonly confirmation = inject(Confirmation);

  protected readonly installed = installed;
  protected readonly databaseText = databaseText;
  protected readonly creatingPhases: Phase[] = [
    { name: 'create', status: 'running' },
    ...waitingPhases,
  ];

  protected readonly picked = signal<Increment | undefined>(undefined);
  protected readonly confirming = signal(false);
  protected readonly creating = signal<'only' | 'both' | undefined>(undefined);
  protected readonly moved = signal(false);
  protected readonly checking = signal(false);

  protected readonly next = createLoader(() =>
    this.api.get<NextVersion>('/admin/nexus/versions/next'),
  );
  protected readonly options = computed<VersionOption<Increment>[]>(() =>
    (this.next.value()?.versions ?? []).map(({ increment, version }) => ({
      value: increment,
      label: labels[increment],
      version,
    })),
  );
  protected readonly increment = computed(() => this.picked() ?? this.suggested());
  protected readonly chosen = computed(() =>
    this.next.value()?.versions.find(({ increment }) => increment === this.increment()),
  );
  protected readonly version = computed(() => this.chosen()?.version ?? '');
  protected readonly ready = computed(
    () =>
      !this.creating() &&
      !this.checking() &&
      this.next.value()?.ci === 'passed' &&
      !!this.chosen()?.free &&
      !!this.chosen()?.compatible,
  );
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
  }));
  private readonly ci = inject(CiWatch);

  constructor() {
    effect(() => {
      const commit = this.next.value()?.commit;
      if (commit) untracked(() => this.follow(commit));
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
    await this.next.load();
    this.checking.set(false);
    this.moved.set(false);
  }

  protected async create() {
    const made = await this.make('only');
    if (made) await this.show(made.version);
  }

  protected async createAndDeploy() {
    this.confirming.set(false);
    const made = await this.make('both');
    if (!made) return;
    const { version, deployment, problem } = made;
    if (deployment) {
      await this.router.navigate(['/nexus/deployments', deployment.id], {
        queryParams: { created: true },
        replaceUrl: true,
      });
      return;
    }
    const error = problem && new ApiProblem(problem.code, problem.details);
    await this.show(version);
    this.toasts.show(`${version} creada, sin desplegar. ${nexusProblem(error)}`, 'bad');
  }

  private async make(kind: 'only' | 'both') {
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
      if (error instanceof ApiProblem && error.code === 'repositoryChanged') this.moved.set(true);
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

  private suggested(): Increment {
    const { notes, versions = [] } = this.next.value() ?? {};
    if (!versions.every(({ compatible }) => compatible)) return 'major';
    return notes?.features.length ? 'minor' : 'patch';
  }
}
