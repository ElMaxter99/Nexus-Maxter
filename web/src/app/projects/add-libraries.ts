import { Component, computed, DestroyRef, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { FirstSteps } from '../connections/first-steps';
import type { Connection } from '../connections/providers';
import { Api, ApiProblem } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { SessionStore } from '../core/session';
import { plural, problemText } from '../core/text';
import { ComponentQueue } from '../setup/component-queue';
import { Draft } from '../setup/draft';
import { Page } from '../shell/page';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Progress } from '../ui/progress';
import { SelectField } from '../ui/select-field';
import type { ProjectDetails } from './project-details';

type Status = 'todo' | 'run' | 'ok' | 'bad';

@Component({
  selector: 'nx-add-libraries',
  imports: [ComponentQueue, Icon, LoadError, Page, Progress, RouterLink, SelectField],
  template: `
    <form (submit)="$event.preventDefault(); add()">
      <nx-page heading="Añadir componente" [back]="statuses() ? undefined : back()" form="open" [task]="true">
        <nx-component-queue [failing]="failing()" />
        @if (found.value(); as current) {
          @if (current.account === null) {
            <div class="empty">
              <span class="emblem accent"><nx-icon name="package" [size]="32" /></span>
              <h2>npm sin conectar</h2>
              <a class="button primary" routerLink="/connections/npm/connect" (click)="steps.leaveComponent()">
                Conectar npm
              </a>
            </div>
          } @else if (statuses()) {
            <nx-progress label="Librerías añadidas" [done]="done()" [total]="chosen().size" />
            <ul class="list">
              @for (name of names(); track name) {
                <li class="row">
                  <span class="dot" [class]="statuses()?.[name] ?? 'todo'">
                    @switch (statuses()?.[name]) {
                      @case ('ok') {
                        <nx-icon name="check" [size]="15" [weight]="2.25" />
                      }
                      @case ('run') {
                        <nx-icon name="spinner" [size]="15" [weight]="2.25" />
                      }
                      @case ('bad') {
                        <nx-icon name="close" [size]="15" [weight]="2.25" />
                      }
                    }
                  </span>
                  <span class="lines">
                    <span class="label-main">{{ name }}</span>
                    @if (problems()[name]; as problem) {
                      <span class="label-sub">{{ problem }}</span>
                    }
                  </span>
                  @if (statuses()?.[name] === 'bad') {
                    <button
                      class="button ghost"
                      type="button"
                      [disabled]="adding()"
                      [attr.aria-label]="'Reintentar ' + name"
                      (click)="retry(name)"
                    >
                      Reintentar
                    </button>
                  }
                </li>
              }
            </ul>
          } @else {
            <nx-select-field
              label="Organización en npm"
              [options]="[{ value: current.account, label: current.account }]"
              [value]="current.account"
            />
            @if (current.packages.length) {
              <div class="list">
                <label class="row check-row">
                  <input
                    type="checkbox"
                    [checked]="chosen().size === current.packages.length"
                    [indeterminate]="chosen().size > 0 && chosen().size < current.packages.length"
                    (change)="toggleAll()"
                  />
                  <span class="lines label-main">Todas</span>
                </label>
                @for (name of current.packages; track name) {
                  <label class="row check-row">
                    <input
                      type="checkbox"
                      [checked]="chosen().has(name)"
                      (change)="toggle(name)"
                    />
                    <span class="lines label-main">{{ name }}</span>
                  </label>
                }
              </div>
            } @else {
              <div class="empty">
                <span class="emblem accent"><nx-icon name="package" [size]="32" /></span>
                <h2>Sin librerías por añadir</h2>
              </div>
            }
          }
        } @else if (found.failure()) {
          <nx-load-error [text]="failureText()" (retry)="found.load()" />
        } @else {
          <span class="skeleton control" aria-busy="true"></span>
          <span class="skeleton block"></span>
        }
        @if (found.value()?.packages?.length) {
          <ng-container foot>
            @if (adding()) {
              <button class="button primary" type="button" disabled aria-busy="true">
                <nx-icon name="spinner" [size]="18" />
                Añadiendo
              </button>
            } @else if (statuses()) {
              <button class="button primary" type="button" (click)="finish()">Terminar</button>
            } @else {
              <button class="button primary" type="submit" [disabled]="!chosen().size">
                Añadir {{ chosen().size || '' }}
              </button>
            }
          </ng-container>
        }
      </nx-page>
    </form>
  `,
})
export class AddLibraries {
  private readonly api = inject(Api);
  protected readonly steps = inject(FirstSteps);
  private readonly draft = inject(Draft);
  private readonly session = inject(SessionStore);
  private readonly confirmation = inject(Confirmation);
  readonly projectId = input.required<string>();
  protected readonly chosen = signal<ReadonlySet<string>>(new Set());
  protected readonly statuses = signal<Record<string, Status> | undefined>(undefined);
  protected readonly problems = signal<Record<string, string>>({});
  protected readonly adding = signal(false);
  private left = false;
  protected readonly back = computed(() => ({
    path: this.draft.path,
    label: 'Tipo de componente',
    query: this.draft.listQuery(),
  }));

  protected readonly found = createLoader(async () => {
    const [connections, project] = await Promise.all([
      this.api.get<Connection[]>('/connections'),
      this.api.get<ProjectDetails>(`/projects/${this.projectId()}`),
    ]);
    const account = connections.find(({ provider }) => provider === 'npm')?.account ?? null;
    if (account === null) return { account, packages: [] };
    const present = new Set(
      project.components.filter(({ target }) => target === 'npm').map(({ name }) => name),
    );
    const packages = await this.api.get<string[]>('/connections/npm/packages');
    const missing = packages.filter((name) => !present.has(name.replace(`@${account}/`, '')));
    this.chosen.set(new Set(missing));
    return { account, packages: missing };
  });
  protected readonly failureText = computed(() => problemText(this.found.failure(), 'npm'));
  protected readonly names = computed(() =>
    (this.found.value()?.packages ?? []).filter((name) => this.chosen().has(name)),
  );
  protected readonly done = computed(
    () => Object.values(this.statuses() ?? {}).filter((status) => status === 'ok').length,
  );

  protected readonly failing = computed(
    () => !this.adding() && Object.values(this.statuses() ?? {}).includes('bad'),
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.left = true;
    });
  }

  protected toggle(name: string) {
    const chosen = new Set(this.chosen());
    if (!chosen.delete(name)) chosen.add(name);
    this.chosen.set(chosen);
  }

  protected toggleAll() {
    const packages = this.found.value()?.packages ?? [];
    this.chosen.set(new Set(this.chosen().size === packages.length ? [] : packages));
  }

  protected async add() {
    if (this.adding() || !this.chosen().size) return;
    this.statuses.set({});
    this.adding.set(true);
    for (const name of this.names()) {
      if (this.left) return;
      await this.addOne(name);
      if (!this.statuses()) break;
    }
    this.adding.set(false);
    await this.leaveWhenComplete();
  }

  protected async retry(name: string) {
    this.adding.set(true);
    await this.addOne(name);
    this.adding.set(false);
    await this.leaveWhenComplete();
  }

  private async addOne(name: string) {
    this.mark(name, 'run');
    this.problems.update(({ [name]: _, ...others }) => others);
    try {
      const outcome = await this.confirmation.guard(() =>
        this.api.post(`/projects/${this.projectId()}/components`, {
          target: 'npm',
          packages: [name],
        }),
      );
      if (outcome === cancelled) return this.statuses.set(undefined);
      this.mark(name, 'ok');
    } catch (error) {
      if (error instanceof ApiProblem && error.code === 'signedOut') return this.session.forget();
      this.mark(name, 'bad');
      this.problems.update((problems) => ({ ...problems, [name]: problemText(error, 'npm') }));
    }
  }

  private mark(name: string, status: Status) {
    this.statuses.update((statuses) => ({ ...statuses, [name]: status }));
  }

  protected finish() {
    if (!this.done()) return this.draft.skip(Object.values(this.problems())[0] ?? '', 'Librerías');
    const name = plural(this.done(), 'librería', 'librerías');
    return this.draft.settle({ state: 'added', name });
  }

  private async leaveWhenComplete() {
    if (this.left || this.done() < this.chosen().size) return;
    await this.finish();
  }
}
