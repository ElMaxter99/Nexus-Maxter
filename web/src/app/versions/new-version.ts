import {
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ChecksCard } from '../ci/checks-card';
import { isActive } from '../ci/ci';
import { CiStatus } from '../ci/ci-status';
import { CiWatch } from '../ci/ci-watch';
import { OtherCis } from '../ci/other-cis';
import { Api, ApiProblem } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { SessionStore } from '../core/session';
import { Toasts } from '../core/toasts';
import { Dot, type DotStatus } from '../deploy/dot';
import { poll } from '../deploy/poll';
import { deploymentProblem } from '../deploy/wording';
import type { FullComponent } from '../projects/project-details';
import { dayAndTime } from '../schedules/schedule';
import { Page } from '../shell/page';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { NeedsConnection } from '../ui/needs-connection';
import { Note } from '../ui/note';
import { Progress } from '../ui/progress';
import { Segments } from '../ui/segments';
import { TargetIcon } from '../ui/target-icon';
import { Toggle } from '../ui/toggle';
import { AWAITED_EVERY, type AwaitedVersion, failureText, hasMoved, isPending } from './awaited';
import { AwaitedCard } from './awaited-card';
import { ChangelogEntry } from './changelog-entry';
import { Merges } from './merges';
import { type Level, type Rehearsal, type Version, versionCheckText } from './version';
import { VersionChanges } from './version-changes';
import { VersionSettingsPage } from './version-settings';

const RECHECK_EVERY = 15_000;

const levelNames: Record<Level, string> = { patch: 'Arreglo', minor: 'Novedad', major: 'Grande' };

@Component({
  providers: [CiWatch],
  imports: [
    AwaitedCard,
    ChecksCard,
    ChangelogEntry,
    CiStatus,
    Dot,
    Field,
    Icon,
    LoadError,
    Merges,
    NeedsConnection,
    Note,
    OtherCis,
    Page,
    Progress,
    RouterLink,
    Segments,
    TargetIcon,
    Toggle,
    VersionChanges,
    VersionSettingsPage,
  ],
  template: `
    @if (unconfigured()) {
      <nx-version-settings [id]="id()" [creates]="back()" (saved)="rehearse()" />
    } @else {
      <nx-page heading="Crear versión" [back]="back()" [task]="true">
        @if (component.failure() && !component.value()) {
          <nx-load-error (retry)="component.load()" />
        } @else {
          <div class="publish">
            <div class="column">
              <div class="component-row phone-only">
                @if (component.value(); as details) {
                  <nx-target-icon [target]="details.target" />
                  <strong>{{ details.name }}</strong>
                } @else {
                  <span class="skeleton tile"></span>
                  <span class="skeleton text"></span>
                }
              </div>
              <p class="from-to mono">
                @if (version(); as current) {
                  @if (current.previousTag) {
                    <span class="muted">{{ current.previousTag }}</span>
                    <nx-icon name="chevron" [size]="16" />
                  }
                  <strong>{{ current.tag }}</strong>
                } @else if (!problem()) {
                  <span class="skeleton text"></span>
                }
              </p>
              @if (failureNote(); as text) {
                <nx-note kind="bad">{{ text }}</nx-note>
              }
              @if (levels(); as options) {
                <nx-segments
                  label="Versión"
                  [options]="options"
                  [value]="level()"
                  (valueChange)="choose($event)"
                  [disabled]="creating() || armed()"
                />
              }
              @if (!problem()) {
                <nx-version-changes
                  [notes]="version()?.notes"
                  [since]="version()?.previousTag ?? null"
                  [url]="changesUrl()"
                  (retry)="rehearse()"
                />
              }
              @if (problem(); as text) {
                <nx-note kind="bad">{{ text }}</nx-note>
              } @else if (conflict(); as merge) {
                <nx-note kind="bad">{{ merge.into }} choca con {{ merge.from }}</nx-note>
                <a class="button" [href]="compareUrl()" target="_blank" rel="noopener">
                  <nx-icon name="external" [size]="18" />
                  Comparar en GitHub
                </a>
              } @else if (rehearsing()) {
                <nx-progress label="Ensayo" [done]="done()" [total]="total()" />
              } @else if (version()?.canDeployPre) {
                <div class="card tight">
                  <nx-toggle
                    label="Desplegar también en PRE"
                    [checked]="armed() ? !!awaited()?.deployPre : deployPre()"
                    (checkedChange)="deployPre.set($event)"
                    [disabled]="creating() || armed()"
                  />
                </div>
              }
            </div>
            <div class="column publish-checks">
              @if (version(); as current) {
                @if (!conflict()) {
                  <nx-checks-card [ci]="ci()" [unmet]="unmet()">
                    <ul class="list checks">
                      @for (check of checks(); track check.name) {
                        @if (check.name === 'ci' && ci(); as known) {
                          <li class="ci-check">
                            <nx-ci-status [known]="known" [version]="current.tag" />
                          </li>
                        } @else if (check.name === 'changelog' && current.changelog; as entry) {
                          <li>
                            <nx-changelog-entry [version]="current.tag" [entry]="entry" />
                          </li>
                        } @else {
                          <li>
                            <nx-dot [status]="check.dot" />
                            <span class="lines" [class.muted]="check.dot === 'none' || check.dot === 'unknown'">
                              {{ check.text }}
                            </span>
                            @if (check.choosesWorkflow) {
                              <a class="button ghost" [routerLink]="settingsPath()">Elegir</a>
                            }
                          </li>
                        }
                      }
                    </ul>
                  </nx-checks-card>
                }
                @if (current.merges.length) {
                  <section class="column">
                    <h2>Ensayo de ramas</h2>
                    <nx-merges [merges]="current.merges" [rehearsing]="rehearsing()" />
                  </section>
                }
                @if (!conflict() && ci() && ci() !== 'passed') {
                  <nx-other-cis [framed]="true" />
                }
                @if (conflict()?.files; as files) {
                  @if (files.length) {
                    <section class="column">
                      <h2>Cambiados en las dos ramas</h2>
                      <ul class="list checks">
                        @for (file of files; track file) {
                          <li>
                            <nx-icon class="clash" name="close" [size]="16" />
                            <span class="lines mono">{{ file }}</span>
                          </li>
                        }
                      </ul>
                    </section>
                  }
                }
              } @else if (!problem()) {
                <nx-checks-card [ci]="undefined" [waiting]="true" aria-busy="true" />
              }
            </div>
            @if (armed() && awaited(); as waiting) {
              <nx-awaited-card
                [text]="waiting.tag + ' se crea al pasar la CI'"
                [detail]="(deploys() ? 'Sale a PRO · ' : 'Programada a mano · ') + dayAndTime(waiting.createdAt)"
                action="No crear"
                [busy]="cancelling() || waiting.status === 'creating'"
                (cancelled)="cancel()"
              />
            } @else if (repeatable()) {
              <div class="column wide-only">
                <button class="button primary" type="button" nxNeedsConnection (click)="rehearse()">
                  <nx-icon name="retry" [size]="18" />
                  Volver a ensayar
                </button>
              </div>
            } @else {
              <form id="create" class="column" (submit)="$event.preventDefault(); waitsForCi() ? program() : create()">
                <nx-field
                  label="Escribe PRO"
                  [mono]="true"
                  [(value)]="typed"
                  [disabled]="!(ready() || waitsForCi()) || creating()"
                />
                <button nxNeedsConnection class="button primary wide-only" type="submit" [disabled]="!confirmed()">
                  <nx-icon [name]="icon()" [size]="18" />
                  {{ label() }}
                </button>
              </form>
            }
          </div>
        }
        @if (component.value() && !armed()) {
          <ng-container foot>
            @if (repeatable()) {
              <button class="button primary phone-only" type="button" nxNeedsConnection (click)="rehearse()">
                <nx-icon name="retry" [size]="18" />
                Volver a ensayar
              </button>
            } @else {
              <button
                nxNeedsConnection
                class="button primary phone-only"
                type="submit"
                form="create"
                [disabled]="!confirmed()"
              >
                <nx-icon [name]="icon()" [size]="18" />
                {{ label() }}
              </button>
            }
          </ng-container>
        }
      </nx-page>
    }
  `,
})
export class NewVersion {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);
  private readonly session = inject(SessionStore);
  private readonly confirmation = inject(Confirmation);

  readonly id = input.required<string>();
  readonly asked = input<string>(undefined, { alias: 'level' });

  protected readonly component = createLoader(async () => {
    const component = await this.api.get<FullComponent>(this.path());
    void this.rehearse();
    return component;
  });
  protected readonly back = computed(() => ({
    path: this.path(),
    label: this.component.value()?.name ?? 'Componente',
  }));
  protected readonly settingsPath = computed(() => `${this.path()}/settings/versions`);
  protected readonly version = signal<Version | undefined>(undefined);
  private readonly choices = signal<Rehearsal['choices']>(null);
  protected readonly level = linkedSignal<Level>(() => {
    const asked = this.asked();
    return asked === 'patch' || asked === 'major' ? asked : 'minor';
  });
  protected readonly deployPre = signal(false);
  protected readonly typed = signal('');
  protected readonly creating = signal(false);
  protected readonly cancelling = signal(false);
  protected readonly awaited = signal<AwaitedVersion | null>(null);
  protected readonly dayAndTime = (moment: string) => dayAndTime(moment);
  private readonly failure = signal<unknown>(undefined);
  private readonly ciWatch = inject(CiWatch);
  private readonly ciCommit = computed(() =>
    this.ci() ? this.version()?.checkedCommit : undefined,
  );
  private attempt = 0;

  protected readonly levels = computed(() => {
    const choices = this.choices();
    return (
      choices &&
      (['patch', 'minor', 'major'] as const).map((value) => ({
        value,
        label: levelNames[value],
        detail: choices[value],
      }))
    );
  });
  protected readonly unconfigured = computed(() => this.unsupported() === 'settings');
  protected readonly problem = computed(() => {
    if (!this.failure()) return undefined;
    if (this.unsupported() === 'branch') return 'Falta alguna rama en GitHub';
    if (this.unsupported() === 'package') return 'No se puede leer package.json';
    return deploymentProblem(this.failure(), 'GitHub');
  });
  protected readonly rehearsing = computed(
    () => !this.failure() && (!this.version() || this.version()?.status === 'rehearsing'),
  );
  protected readonly conflict = computed(() =>
    this.version()?.merges.find(({ status }) => status === 'conflict'),
  );
  protected readonly checks = computed(() => {
    const { checks = [], tag = '' } = this.version() ?? {};
    return checks.map((check) => ({
      ...check,
      dot: (['package', 'native'].includes(check.name) && check.status === 'none'
        ? 'approval'
        : check.status) as DotStatus,
      text: versionCheckText(check, tag),
      choosesWorkflow:
        ['tagWorkflow', 'noTagWorkflow'].includes(check.name) && check.status === 'failed',
    }));
  });
  /** Nothing to follow while GitHub does not answer or when the repository has no CI. */
  protected readonly ci = computed(() => {
    const status = this.version()?.checks.find(({ name }) => name === 'ci')?.status;
    return status === 'running' || status === 'failed' || status === 'passed' ? status : undefined;
  });
  protected readonly unmet = computed(
    () =>
      this.version()?.checks.filter(
        ({ name, blocking, status }) =>
          blocking && !(name === 'ci' && this.ci()) && status !== 'passed' && status !== 'running',
      ).length ?? 0,
  );
  protected readonly deploys = computed(
    () => !!this.version()?.checks.some(({ name }) => name === 'tagWorkflow'),
  );
  protected readonly armed = computed(() => {
    const awaited = this.awaited();
    return isPending(awaited) && awaited?.versionId === this.version()?.id;
  });
  /** It was waiting on this page, so what it rehearsed is no longer good. */
  private readonly isSpent = computed(() => {
    const awaited = this.awaited();
    return awaited?.status === 'failed' && awaited.versionId === this.version()?.id;
  });
  protected readonly failureNote = computed(() => {
    const awaited = this.awaited();
    const version = this.version();
    if (!awaited || !version) return undefined;
    if (hasMoved(awaited)) return 'La rama ha cambiado. No se ha creado nada';
    return failureText(awaited, awaited.tag, { commit: version.checkedCommit, ci: this.ci() });
  });
  protected readonly total = computed(() => {
    const { checks = [1, 2, 3, 4], merges = [] } = this.version() ?? {};
    return checks.length + merges.length;
  });
  protected readonly done = computed(() => {
    const { checks = [], merges = [] } = this.version() ?? {};
    return checks.length + merges.filter(({ status }) => status !== 'waiting').length;
  });
  private readonly blocked = computed(() => this.blockedBy('failed', 'none', 'unknown'));
  protected readonly waitsForCi = computed(
    () =>
      this.version()?.status === 'ready' &&
      !this.blocked() &&
      !this.isSpent() &&
      this.blockedBy('running'),
  );
  protected readonly ready = computed(
    () =>
      this.version()?.status === 'ready' &&
      !this.failure() &&
      !this.blocked() &&
      !this.waitsForCi() &&
      !this.isSpent(),
  );
  /** The changes are asked for again from their own card. */
  private readonly waitsForChanges = computed(() => {
    const { status, notes, checks = [] } = this.version() ?? {};
    const failing = checks.filter(
      (check) => check.blocking && !['passed', 'running'].includes(check.status),
    );
    return (
      !this.failure() &&
      status === 'ready' &&
      notes === null &&
      failing.length > 0 &&
      failing.every(({ name }) => name === 'changelog')
    );
  });
  protected readonly repeatable = computed(
    () => !this.rehearsing() && !this.ready() && !this.waitsForCi() && !this.waitsForChanges(),
  );
  protected readonly working = computed(() => this.rehearsing() || this.creating());
  protected readonly confirmed = computed(
    () => (this.ready() || this.waitsForCi()) && !this.creating() && this.typed().trim() === 'PRO',
  );
  protected readonly label = computed(() => {
    if (this.rehearsing()) return 'Ensayando';
    const { tag } = this.version() ?? {};
    if (this.waitsForCi()) return this.creating() ? 'Programando' : `Crear ${tag} al pasar la CI`;
    return this.creating() ? 'Creando' : `Crear ${tag}`;
  });
  protected readonly icon = computed(() => {
    if (this.working()) return 'spinner';
    return this.waitsForCi() ? 'clock' : 'tag';
  });
  protected readonly compareUrl = computed(
    () => `${this.repositoryUrl()}/compare/${this.conflict()?.into}...${this.conflict()?.from}`,
  );
  protected readonly changesUrl = computed(() => {
    const { previousTag, target, checkedCommit } = this.version() ?? {};
    return `${this.repositoryUrl()}/compare/${previousTag ?? target}...${checkedCommit}`;
  });
  private readonly watch = poll(
    () => this.recheck(),
    () => (this.waitsForCi() ? RECHECK_EVERY : null),
  );
  private readonly watchAwaited = poll(
    () => this.look(),
    () => (this.armed() ? AWAITED_EVERY : null),
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => this.attempt++);
    effect(() => {
      const commit = this.ciCommit();
      if (commit) untracked(() => this.followCi(commit));
    });
    effect(() => {
      if (this.armed()) untracked(() => this.watchAwaited());
    });
  }

  protected choose(level: Level) {
    this.level.set(level);
    return this.rehearse();
  }

  /** Tries the merges one by one, until another rehearsal takes its place. */
  protected async rehearse() {
    const attempt = ++this.attempt;
    const isKnown = this.awaited()?.status === 'failed';
    this.awaited.set(null);
    this.ciWatch.stop();
    this.version.set(undefined);
    this.failure.set(undefined);
    this.typed.set('');
    try {
      if (isKnown) await this.api.delete(this.awaitedPath()).catch(() => {});
      let version: Version = await this.api.post<Rehearsal>(`${this.path()}/version/rehearsals`, {
        level: this.level(),
      });
      if (attempt !== this.attempt) return;
      const { choices } = version as Rehearsal;
      await this.recall(version, choices);
      if (attempt !== this.attempt) return;
      this.choices.set(choices);
      this.version.set(version);
      while (version.status === 'rehearsing') {
        version = await this.advance(version);
        if (attempt !== this.attempt) return;
        this.version.set(version);
      }
      this.watch();
    } catch (error) {
      if (attempt === this.attempt) await this.fail(error);
    }
  }

  protected async create() {
    const version = this.version();
    if (!version || !this.confirmed()) return;
    this.creating.set(true);
    try {
      const answer = await this.confirmation.launch((identity) =>
        this.api.post(
          `/versions/${version.id}/create`,
          {
            confirmation: 'PRO',
            deployPre: version.canDeployPre && this.deployPre(),
          },
          { identity },
        ),
      );
      if (answer !== cancelled) await this.follow(version.id);
    } catch (error) {
      this.toasts.show(deploymentProblem(error, 'GitHub'), 'bad');
      await this.settle(version.id);
    } finally {
      this.creating.set(false);
    }
  }

  /** Leaves it for when the CI passes, although nobody is here by then. */
  protected async program() {
    const version = this.version();
    if (!version || !this.confirmed()) return;
    this.creating.set(true);
    const body = {
      confirmation: 'PRO',
      deployPre: version.canDeployPre && this.deployPre(),
    };
    try {
      const answer = await this.confirmation.launch((identity) =>
        this.api.post(`/versions/${version.id}/await`, body, { identity }),
      );
      if (answer !== cancelled) {
        this.awaited.set(await this.api.get<AwaitedVersion | null>(this.awaitedPath()));
      }
    } catch (error) {
      this.toasts.show(`${deploymentProblem(error, 'GitHub')}. No se ha programado`, 'bad');
    }
    this.creating.set(false);
  }

  protected async cancel() {
    this.cancelling.set(true);
    try {
      await this.api.delete(this.awaitedPath());
      this.awaited.set(null);
      this.watch();
    } catch (error) {
      this.toasts.show(deploymentProblem(error, 'GitHub'), 'bad');
      await this.look();
    }
    this.cancelling.set(false);
  }

  /** Whether it was already waiting for the CI, with what was chosen then. */
  private async recall({ id, tag, checkedCommit }: Version, choices: Rehearsal['choices']) {
    const awaited = await this.api.get<AwaitedVersion | null>(this.awaitedPath()).catch(() => null);
    this.awaited.set(awaited);
    const isOld = hasMoved(awaited) || awaited?.commit !== checkedCommit;
    if (awaited?.status === 'failed' && isOld) {
      void this.api.delete(this.awaitedPath()).catch(() => {});
    }
    if (awaited?.versionId !== id || !choices) return;
    const chosen = (['patch', 'minor', 'major'] as const).find((level) =>
      tag.endsWith(choices[level]),
    );
    if (chosen) this.level.set(chosen);
  }

  /** Whoever stays sees it happen, as if they had pressed the button. */
  private async look() {
    const { attempt } = this;
    const awaited = await this.api
      .get<AwaitedVersion | null>(this.awaitedPath())
      .catch(() => undefined);
    if (awaited === undefined || attempt !== this.attempt) return;
    if (awaited?.status === 'created') await this.follow(awaited.versionId);
    else {
      this.awaited.set(awaited);
      if (!isPending(awaited)) await this.recheck();
    }
  }

  private awaitedPath() {
    return `${this.path()}/version/awaited`;
  }

  /** The version may have been created even when its answer does not arrive. */
  private async settle(id: string) {
    try {
      const version = await this.api.get<Version>(`/versions/${id}`);
      if (version.status === 'created' || version.status === 'refused') await this.follow(id);
      else this.version.set(version);
    } catch {}
  }

  private followCi(commit: string) {
    void this.ciWatch.follow(
      `${this.path()}/version/ci`,
      commit,
      (run) => {
        const known = this.ci();
        if (this.version()?.status !== 'ready' || !known) return true;
        if (!run) return known !== 'running';
        if (isActive(run)) return known === 'running';
        return known === (run.status === 'passed' ? 'passed' : 'failed');
      },
      async () => {
        await this.recheck();
        this.watch();
      },
    );
  }

  private async recheck() {
    const version = this.version();
    if (!version) return;
    const { attempt } = this;
    try {
      const found = await this.advance(version);
      if (attempt === this.attempt) this.version.set(found);
    } catch (error) {
      if (attempt === this.attempt) await this.fail(error);
    }
  }

  private async fail(error: unknown) {
    if (error instanceof ApiProblem && error.code === 'signedOut') await this.session.forget();
    else this.failure.set(error);
  }

  private advance({ id }: Version) {
    return this.api.post<Version>(`/versions/${id}/advance`, {});
  }

  private follow(id: string) {
    return this.router.navigate(['/components', this.id(), 'versions', id], { replaceUrl: true });
  }

  private blockedBy(...statuses: string[]) {
    return !!this.version()?.checks.some(
      ({ blocking, status }) => blocking && statuses.includes(status),
    );
  }

  private unsupported() {
    const failure = this.failure();
    return failure instanceof ApiProblem && failure.code === 'notSupported'
      ? failure.details.reason
      : undefined;
  }

  private repositoryUrl() {
    return `https://github.com/${this.component.value()?.repository}`;
  }

  private path() {
    return `/components/${this.id()}`;
  }
}
