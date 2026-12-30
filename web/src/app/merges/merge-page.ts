import { Component, computed, DestroyRef, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api, ApiProblem } from '../core/api';
import { SessionStore } from '../core/session';
import { plural } from '../core/text';
import { Toasts } from '../core/toasts';
import type { Operation } from '../deploy/deployment';
import { Dot } from '../deploy/dot';
import { poll } from '../deploy/poll';
import { deploymentProblem } from '../deploy/wording';
import { Commits } from '../projects/commits';
import type { FullComponent } from '../projects/project-details';
import { Page } from '../shell/page';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { NeedsConnection } from '../ui/needs-connection';
import { Note } from '../ui/note';
import { Progress } from '../ui/progress';
import { BranchList } from './branch-list';
import {
  type Comparison,
  checkRows,
  deploymentRows,
  type Mergeable,
  type MergeChecks,
  type Outcome,
  progressRows,
  type Rehearsal,
  type Row,
} from './merge';

const FOLLOW_EVERY = 3_000;
const STEPS = 3;

/** Takes a branch to PRE: it is tried first without touching anything, and only then merged. */
@Component({
  imports: [
    BranchList,
    Commits,
    Dot,
    Icon,
    LoadError,
    NeedsConnection,
    Note,
    Page,
    Progress,
    RouterLink,
  ],
  template: `
    <nx-page heading="Mezclar rama en PRE" [back]="back()" [task]="true">
      @if (component.failure() && !component.value()) {
        <nx-load-error (retry)="component.load()" />
      } @else if (!branch()) {
        @if (hasNoBranch()) {
          <div class="empty">
            <span class="emblem accent"><nx-icon name="git" [size]="32" /></span>
            <h2>PRE no tiene rama</h2>
            <a nxNeedsConnection class="button primary" [routerLink]="back().path + '/settings'">
              Elegir rama
            </a>
          </div>
        } @else if (listProblem(); as text) {
          <nx-note kind="bad">{{ text }}</nx-note>
          <button class="button inline-action" type="button" nxNeedsConnection (click)="branches.load()">
            <nx-icon name="retry" [size]="18" />
            Reintentar
          </button>
        } @else {
          <nx-branch-list [branches]="branches.value()?.branches" (chosen)="choose($event)" />
        }
      } @else {
        <div class="publish">
          <div class="column">
            <div class="card merge-route">
              <span class="tile"><nx-icon name="git" [size]="18" /></span>
              <span class="lines">
                <strong class="mono">{{ branch() }}</strong>
                <span class="merge-into mono">
                  <nx-icon name="chevron" [size]="14" />
                  <span class="visually-hidden">en</span>
                  {{ into() }}
                </span>
              </span>
              @if (!isMerging() && !merged()) {
                <button class="button ghost" type="button" aria-label="Cambiar de rama" (click)="change()">
                  Cambiar
                </button>
              }
            </div>
            @if (notice(); as note) {
              <nx-note [kind]="note.kind">{{ note.text }}</nx-note>
            }
            @if (link(); as target) {
              <a class="button" [href]="target.url" target="_blank" rel="noopener">
                <nx-icon name="external" [size]="18" />
                {{ target.label }}
              </a>
            }
            @if (isRehearsing()) {
              <div class="card">
                <nx-progress label="Simulación" status="Simulación" [done]="done()" [total]="steps" />
              </div>
            }
            @if (showsCommits()) {
              <section class="column">
                <div class="merge-title">
                  <h2>{{ merged() ? 'Ha entrado' : 'Entra' }} en {{ into() }}</h2>
                  @if (comparison(); as found) {
                    <span class="muted">{{ countOf(found) }}</span>
                  }
                </div>
                @if (comparison(); as found) {
                  <nx-commits [commits]="found.commits" />
                } @else {
                  <div class="list" aria-hidden="true">
                    @for (row of [1, 2, 3]; track row) {
                      <div class="row">
                        <span class="lines stack tight">
                          <span class="skeleton text"></span>
                          <span class="skeleton text short"></span>
                        </span>
                      </div>
                    }
                  </div>
                }
              </section>
            }
          </div>
          @if (conflicts().length) {
            <section class="column publish-checks">
              <div class="merge-title">
                <h2>Archivos en conflicto</h2>
                <span class="muted">{{ conflicts().length }}</span>
              </div>
              <ul class="list checks">
                @for (file of conflicts(); track file) {
                  <li>
                    <nx-icon class="clash" name="close" [size]="16" />
                    <span class="lines mono">{{ file }}</span>
                  </li>
                }
              </ul>
            </section>
          } @else if (rows().length) {
            <section class="column publish-checks">
              <h2>{{ isMerging() || merged() ? 'Despliegue en PRE' : 'Comprobaciones' }}</h2>
              <ul class="list checks merge-steps" [attr.aria-busy]="isRehearsing() || isMerging()">
                @for (row of rows(); track $index) {
                  <li>
                    <nx-dot [status]="row.dot" />
                    <span class="lines">{{ row.text }}</span>
                    <span class="detail">{{ row.detail }}</span>
                  </li>
                }
              </ul>
            </section>
          }
          <div class="column wide-only">
            @if (operationPath(); as path) {
              <a class="button primary" [routerLink]="path">
                <nx-icon name="rocket" [size]="18" />
                Ver despliegue
              </a>
            } @else if (action(); as next) {
              <button class="button primary" type="button" nxNeedsConnection [disabled]="next.isBusy" (click)="next.run()">
                <nx-icon [name]="next.icon" [size]="18" />
                {{ next.label }}
              </button>
            }
          </div>
        </div>
      }
      @if (branch()) {
        <ng-container foot>
          @if (operationPath(); as path) {
            <a class="button primary phone-only" [routerLink]="path">
              <nx-icon name="rocket" [size]="18" />
              Ver despliegue
            </a>
          } @else if (action(); as next) {
            <button class="button primary phone-only" type="button" nxNeedsConnection [disabled]="next.isBusy" (click)="next.run()">
              <nx-icon [name]="next.icon" [size]="18" />
              {{ next.label }}
            </button>
          }
        </ng-container>
      }
    </nx-page>
  `,
})
export class MergePage {
  private readonly api = inject(Api);
  private readonly session = inject(SessionStore);
  private readonly toasts = inject(Toasts);

  readonly id = input.required<string>();

  protected readonly steps = STEPS;
  protected readonly component = createLoader(() => this.api.get<FullComponent>(this.path()));
  protected readonly branches = createLoader(() =>
    this.api.get<Mergeable>(`${this.path()}/branches`),
  );
  protected readonly branch = signal<string | undefined>(undefined);
  protected readonly comparison = signal<Comparison | undefined>(undefined);
  private readonly rehearsal = signal<Rehearsal | undefined>(undefined);
  private readonly checks = signal<MergeChecks | undefined>(undefined);
  private readonly failure = signal<unknown>(undefined);
  private readonly outcome = signal<Outcome | undefined>(undefined);
  private readonly operation = signal<Operation | undefined>(undefined);
  protected readonly isMerging = signal(false);
  private readonly now = signal(Date.now());
  private attempt = 0;

  protected readonly back = computed(() => ({
    path: this.path(),
    label: this.component.value()?.name ?? 'Componente',
  }));
  protected readonly into = computed(
    () => this.comparison()?.into ?? this.branches.value()?.into ?? '',
  );
  protected readonly hasNoBranch = computed(() => {
    const failure = this.branches.failure();
    return (
      failure instanceof ApiProblem &&
      failure.code === 'notSupported' &&
      failure.details.reason === 'branch'
    );
  });
  protected readonly listProblem = computed(() => {
    const failure = this.branches.failure();
    return failure && !this.branches.value() ? deploymentProblem(failure, 'GitHub') : undefined;
  });
  protected readonly merged = computed(() => {
    const outcome = this.outcome();
    return outcome?.status === 'merged' ? outcome : undefined;
  });
  protected readonly conflicts = computed(() => this.rehearsal()?.conflicts ?? []);
  private readonly isClashing = computed(
    () => this.conflicts().length > 0 || this.outcome()?.status === 'conflict',
  );
  private readonly isCurrent = computed(
    () => this.comparison()?.count === 0 || this.outcome()?.status === 'current',
  );
  protected readonly isRehearsing = computed(
    () => !this.failure() && !this.isClashing() && !this.isCurrent() && !this.checks(),
  );
  protected readonly done = computed(
    () => [this.comparison(), this.rehearsal(), this.checks()].filter(Boolean).length,
  );
  protected readonly showsCommits = computed(
    () => !this.failure() && !this.isClashing() && !this.isCurrent(),
  );
  private readonly status = computed(() => {
    const merged = this.merged();
    if (!merged) return undefined;
    if (!merged.operationId) return merged.isQueued ? 'queued' : 'failed';
    return this.operation()?.status ?? 'running';
  });

  protected readonly notice = computed((): { kind: 'ok' | 'bad'; text: string } | undefined => {
    const into = this.into();
    const outcome = this.outcome();
    const bad = (text: string) => ({ kind: 'bad' as const, text });
    if (this.failure()) return bad(deploymentProblem(this.failure(), 'GitHub'));
    if (this.isClashing()) return bad(`${this.branch()} choca con ${into}`);
    if (this.isCurrent())
      return { kind: 'ok', text: `${into} ya tiene todo lo de ${this.branch()}` };
    if (outcome?.status === 'moved') {
      return bad(`${outcome.branch} ha cambiado. No se ha mezclado nada`);
    }
    if (outcome?.status === 'protected') {
      return bad(`GitHub no deja escribir en ${into}. No se ha mezclado nada`);
    }
    if (this.status() === 'succeeded') return { kind: 'ok', text: 'Ya está en PRE' };
    if (this.status() === 'failed' || this.status() === 'cancelled') {
      return bad(`Mezclada en ${into}, pero PRE no se ha desplegado`);
    }
    return undefined;
  });
  protected readonly link = computed(() => {
    const repository = `https://github.com/${this.component.value()?.repository}`;
    if (this.isClashing()) {
      return {
        label: 'Comparar en GitHub',
        url: `${repository}/compare/${this.into()}...${this.branch()}`,
      };
    }
    if (this.outcome()?.status === 'protected') {
      return { label: 'Reglas de la rama', url: `${repository}/settings/branches` };
    }
    return undefined;
  });
  protected readonly rows = computed((): Row[] => {
    if (this.isMerging() || this.merged()) {
      return deploymentRows(this.into(), this.merged(), this.operation(), this.now());
    }
    if (this.isCurrent() || this.isClashing()) return [];
    if (this.failure()) {
      return ['Conflictos', 'CI de la rama'].map((text) => ({
        dot: 'cut',
        text,
        detail: 'Sin datos',
      }));
    }
    const [rehearsal, checks] = [this.rehearsal(), this.checks()];
    return rehearsal && checks
      ? checkRows(rehearsal, checks, this.outcome()?.status === 'moved')
      : progressRows(this.comparison(), rehearsal);
  });
  protected readonly operationPath = computed(() => {
    const operationId = this.merged()?.operationId;
    return operationId ? `/operations/${operationId}` : undefined;
  });
  protected readonly action = computed(() => {
    if (this.merged()) return undefined;
    if (this.isMerging()) {
      return { label: 'Mezclando', icon: 'spinner' as const, isBusy: true, run: () => {} };
    }
    if (this.isCurrent()) {
      return {
        label: 'Elegir otra rama',
        icon: 'git' as const,
        isBusy: false,
        run: () => this.change(),
      };
    }
    if (this.failure() || this.isClashing() || this.outcome()) {
      return {
        label: 'Volver a simular',
        icon: 'retry' as const,
        isBusy: false,
        run: () => this.rehearse(),
      };
    }
    return {
      label: 'Mezclar y desplegar',
      icon: 'git' as const,
      isBusy: this.isRehearsing(),
      run: () => this.merge(),
    };
  });
  protected readonly countOf = ({ count }: Comparison) => plural(count, 'commit', 'commits');

  private readonly watch = poll(
    () => this.follow(),
    () => (this.status() === 'running' ? FOLLOW_EVERY : null),
  );

  constructor() {
    const ticking = setInterval(() => this.now.set(Date.now()), 1_000);
    inject(DestroyRef).onDestroy(() => {
      this.attempt++;
      clearInterval(ticking);
    });
  }

  protected choose(branch: string) {
    this.branch.set(branch);
    return this.rehearse();
  }

  protected change() {
    this.forget();
    this.branch.set(undefined);
    void this.branches.load();
  }

  /** Each step is asked for apart, until another simulation takes its place. */
  private async rehearse() {
    this.forget();
    const { attempt } = this;
    const isOld = () => attempt !== this.attempt;
    const ask = <Answer>(step: string, body: object) =>
      this.api.post<Answer>(`${this.path()}/merges/${step}`, body);
    try {
      const comparison = await ask<Comparison>('compare', { branch: this.branch() });
      if (isOld()) return;
      this.comparison.set(comparison);
      if (comparison.count === 0) return;
      const { head, base } = comparison;
      const rehearsal = await ask<Rehearsal>('rehearsal', { head, base });
      if (isOld()) return;
      this.rehearsal.set(rehearsal);
      if (rehearsal.conflicts.length > 0) return;
      const checks = await ask<MergeChecks>('checks', { head });
      if (!isOld()) this.checks.set(checks);
    } catch (error) {
      if (isOld()) return;
      if (error instanceof ApiProblem && error.code === 'signedOut') await this.session.forget();
      else this.failure.set(error);
    }
  }

  private async merge() {
    const { head, base } = this.comparison() ?? {};
    this.isMerging.set(true);
    try {
      const body = { branch: this.branch(), head, base };
      this.outcome.set(await this.api.post<Outcome>(`${this.path()}/merges`, body));
      this.isMerging.set(false);
      if (this.merged()?.operationId) await this.follow();
      this.watch();
    } catch (error) {
      this.toasts.show(deploymentProblem(error, 'GitHub'), 'bad');
      this.isMerging.set(false);
      // Without an answer it may have been merged, and looking again tells it.
      await this.rehearse();
    }
  }

  private async follow() {
    const operationId = this.merged()?.operationId;
    const found = await this.api
      .get<Operation>(`/operations/${operationId}`)
      .catch(() => undefined);
    if (found) this.operation.set(found);
  }

  private forget() {
    this.attempt++;
    this.comparison.set(undefined);
    this.rehearsal.set(undefined);
    this.checks.set(undefined);
    this.failure.set(undefined);
    this.outcome.set(undefined);
    this.operation.set(undefined);
  }

  private path() {
    return `/components/${this.id()}`;
  }
}
