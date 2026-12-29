import { Component, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Api, ApiProblem } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { Toasts } from '../core/toasts';
import type { Activity, Check, Plan } from '../deploy/deployment';
import { poll } from '../deploy/poll';
import { deploymentProblem } from '../deploy/wording';
import type { FullComponent } from '../projects/project-details';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { TargetIcon } from '../ui/target-icon';
import { libraryVersions } from './library-versions';
import { accountOf, type Publication } from './publication';
import { PublicationChecks } from './publication-checks';
import { Publisher } from './publisher';

type PublicationPlan = Plan & { publication: Publication };

const RECHECK_EVERY = 15_000;

const lacksKey = ({ name, status }: Check) =>
  name === 'npmKey' && (status === 'none' || status === 'failed');

@Component({
  imports: [
    Badge,
    Field,
    Icon,
    LoadError,
    Note,
    Page,
    PublicationChecks,
    Publisher,
    RouterLink,
    TargetIcon,
  ],
  template: `
    <nx-page heading="Publicar" [back]="back()" [task]="true">
      @if (library.failure() && !library.value()) {
        <nx-load-error (retry)="library.load()" />
      } @else if (missingWorkflow()) {
        <div class="component-row phone-only">
          <nx-target-icon target="npm" />
          <strong>{{ library.value()?.name }}</strong>
        </div>
        <div class="empty">
          <span class="emblem accent"><nx-icon name="git" [size]="32" /></span>
          <h2>Sin workflow de publicación</h2>
          <a class="button primary" [routerLink]="['/components', libraryId(), 'workflows']">
            <nx-icon name="plus" [size]="18" />
            Añadir workflow
          </a>
        </div>
      } @else {
        @if (problem(); as text) {
          <nx-note kind="bad">{{ text }}</nx-note>
        }
        <div class="publish">
          <div class="column">
            <div class="component-row">
              @if (library.value(); as details) {
                <nx-target-icon target="npm" />
                <strong>{{ details.name }}</strong>
              } @else {
                <span class="skeleton tile"></span>
                <span class="skeleton text"></span>
              }
            </div>
            <p class="from-to mono">
              @if (library.value()) {
                @if (from(); as version) {
                  <span class="muted">{{ version }}</span>
                  <nx-icon name="chevron" [size]="16" />
                }
                <strong>{{ version() }}</strong>
                @if (isFirst()) {
                  <nx-badge kind="new" icon="plus">Primera versión</nx-badge>
                }
              } @else {
                <span class="skeleton text"></span>
              }
            </p>
          </div>
          <div class="column publish-checks">
            <section class="column" [attr.aria-busy]="checking()">
              <h2>Comprobaciones</h2>
              @if (plan(); as found) {
                <nx-publication-checks [plan]="found" [libraryId]="libraryId()" [ciUrl]="ciUrl()" />
              } @else if (checking()) {
                <ul class="list checks" aria-hidden="true">
                  @for (row of [1, 2, 3, 4]; track row) {
                    <li><span class="skeleton dot"></span><span class="skeleton text"></span></li>
                  }
                </ul>
              }
              @if (missingKey(); as missing) {
                <a
                  class="button primary"
                  [routerLink]="['/connections/npm', missing.account, 'key']"
                  [queryParams]="{ library: libraryId() }"
                >
                  <nx-icon name="key" [size]="18" />
                  {{ missing.label }}
                </a>
              }
            </section>
            @if (unusedPublisher(); as publication) {
              <nx-publisher [publication]="publication" />
            }
          </div>
          @if (recheckable()) {
            <div class="column wide-only">
              <button class="button primary" type="button" (click)="check()">
                <nx-icon name="retry" [size]="18" />
                Volver a comprobar
              </button>
            </div>
          } @else {
            <form id="publish" class="column" (submit)="$event.preventDefault(); launch()">
              <nx-field
                [label]="'Escribe ' + version()"
                [mono]="true"
                [(value)]="typed"
                [disabled]="!ready()"
              />
              <button class="button primary wide-only" type="submit" [disabled]="!confirmed()">
                <nx-icon [name]="working() ? 'spinner' : 'rocket'" [size]="18" />
                {{ label() }}
              </button>
            </form>
          }
        </div>
      }
      @if (library.value() && !missingWorkflow()) {
        <ng-container foot>
          @if (recheckable()) {
            <button class="button primary phone-only" type="button" (click)="check()">
              <nx-icon name="retry" [size]="18" />
              Volver a comprobar
            </button>
          } @else {
            <button
              class="button primary phone-only"
              type="submit"
              form="publish"
              [disabled]="!confirmed()"
            >
              <nx-icon [name]="working() ? 'spinner' : 'rocket'" [size]="18" />
              {{ label() }}
            </button>
          }
        </ng-container>
      }
    </nx-page>
  `,
})
export class PublishPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);
  private readonly confirmation = inject(Confirmation);

  readonly libraryId = input.required<string>();

  protected readonly library = createLoader(async () => {
    const library = await this.api.get<FullComponent>(this.path());
    void this.check();
    return library;
  });
  protected readonly back = computed(() => ({
    path: `/libraries/${this.libraryId()}`,
    label: this.library.value()?.name ?? 'Librería',
  }));
  protected readonly plan = signal<PublicationPlan | undefined>(undefined);
  protected readonly checking = signal(true);
  protected readonly launching = signal(false);
  protected readonly typed = signal('');
  private readonly failure = signal<unknown>(undefined);

  protected readonly from = computed(
    () => this.library.value()?.environments[0]?.deployed?.version ?? undefined,
  );
  protected readonly version = computed(
    () =>
      this.plan()?.candidate.version ??
      libraryVersions(this.library.value() ?? { environments: [] }).repository,
  );
  protected readonly missingWorkflow = computed(() => this.unsupported() === 'workflow');
  protected readonly problem = computed(() => {
    if (this.unsupported() === 'package') return 'package.json tiene otro nombre';
    if (this.failure()) return deploymentProblem(this.failure(), 'GitHub');
    const unknown = this.plan()?.checks.find(
      ({ status, blocking }) => blocking && status === 'unknown',
    );
    const inNpm = unknown?.name === 'unpublished' || unknown?.name === 'npmKey';
    return unknown && `${inNpm ? 'npm' : 'GitHub'} no responde`;
  });
  protected readonly isFirst = computed(() => {
    const plan = this.plan();
    return plan ? plan.checks.some(({ name }) => name === 'packageName') : !this.from();
  });
  protected readonly missingKey = computed(() => {
    const { checks = [], publication } = this.plan() ?? {};
    const key = checks.find(lacksKey);
    if (!key || !publication) return undefined;
    return {
      account: accountOf(publication.packageName),
      label: key.status === 'none' ? 'Añadir clave' : 'Cambiar clave',
    };
  });
  private readonly waits = computed(() => {
    const plan = this.plan();
    return (
      !!plan &&
      !plan.ready &&
      plan.checks.every(
        (check) =>
          !check.blocking ||
          check.status === 'passed' ||
          check.status === 'running' ||
          lacksKey(check),
      )
    );
  });
  private readonly waitsForCi = computed(
    () => this.waits() && !!this.plan()?.checks.some(({ status }) => status === 'running'),
  );
  protected readonly ready = computed(() => !this.checking() && !!this.plan()?.ready);
  protected readonly recheckable = computed(
    () => !this.checking() && !this.ready() && !this.waits(),
  );
  protected readonly working = computed(() => this.checking() || this.launching());
  protected readonly confirmed = computed(
    () => this.ready() && !this.launching() && this.typed().trim() === this.version(),
  );
  protected readonly label = computed(() => {
    if (this.checking()) return 'Comprobando';
    return this.launching() ? 'Lanzando' : `Publicar ${this.version()}`;
  });
  protected readonly unusedPublisher = computed(() => {
    const plan = this.plan();
    const publisher = plan?.checks.find(({ name }) => name === 'publisher');
    return !publisher || publisher.status === 'passed' ? undefined : plan?.publication;
  });
  protected readonly ciUrl = computed(() => {
    const { publication, candidate } = this.plan() ?? {};
    return `https://github.com/${publication?.repository}/commit/${candidate?.commit}/checks`;
  });
  private readonly watch = poll(
    () => this.recheck(),
    () => (this.waitsForCi() ? RECHECK_EVERY : null),
  );

  protected check() {
    this.plan.set(undefined);
    this.failure.set(undefined);
    this.checking.set(true);
    return this.recheck();
  }

  protected async launch() {
    if (!this.confirmed()) return;
    this.launching.set(true);
    try {
      const started = await this.confirmation.launch((identity) =>
        this.api.post<{ operationId: string }>(
          `${this.path()}/deployments`,
          {
            environment: 'pro',
            confirmation: this.version(),
          },
          { identity },
        ),
      );
      if (started !== cancelled) await this.follow(started.operationId);
    } catch (error) {
      this.toasts.show(deploymentProblem(error, 'GitHub'), 'bad');
      await this.check();
    } finally {
      this.launching.set(false);
    }
  }

  private async recheck() {
    try {
      const { operations } = await this.api.get<Activity>(`${this.path()}/operations`);
      const active = operations.find(({ status }) => status === 'running');
      if (active) {
        await this.follow(active.id);
        return;
      }
      this.plan.set(
        await this.api.post<PublicationPlan>(`${this.path()}/deployments/plan`, {
          environment: 'pro',
        }),
      );
      this.failure.set(undefined);
    } catch (error) {
      this.plan.set(undefined);
      this.failure.set(error);
    }
    this.checking.set(false);
    this.watch();
  }

  private follow(id: string) {
    return this.router.navigate(['/libraries', this.libraryId(), 'publications', id], {
      replaceUrl: true,
    });
  }

  private unsupported() {
    const failure = this.failure();
    return failure instanceof ApiProblem && failure.code === 'notSupported'
      ? failure.details.reason
      : undefined;
  }

  private path() {
    return `/components/${this.libraryId()}`;
  }
}
