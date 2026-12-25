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
import type { ProjectDetails } from './project-details';

type Account = { name: string; packages: string[] | null };
type Status = 'todo' | 'run' | 'ok' | 'bad';

const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

@Component({
  selector: 'nx-add-libraries',
  imports: [ComponentQueue, Icon, LoadError, Page, Progress, RouterLink],
  template: `
    <form (submit)="$event.preventDefault(); add()">
      <nx-page heading="Añadir componente" [back]="statuses() ? undefined : back()" form="open" [task]="true">
        <nx-component-queue [failing]="failing()" />
        @if (found.value(); as current) {
          @if (current.connected === false) {
            <div class="empty">
              <span class="emblem accent"><nx-icon name="package" [size]="32" /></span>
              <h2>npm sin conectar</h2>
              <a class="button primary" routerLink="/connections/npm/connect" (click)="steps.leaveComponent()">
                Conectar npm
              </a>
            </div>
          } @else if (statuses()) {
            <nx-progress label="Librerías añadidas" [done]="done()" [total]="names().length" />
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
            @if (current.accounts.length) {
              <label class="search wide">
                <span class="visually-hidden">Buscar librerías</span>
                <nx-icon name="search" [size]="18" />
                <input
                  #box
                  class="input"
                  type="search"
                  placeholder="Buscar"
                  autocomplete="off"
                  autocapitalize="none"
                  spellcheck="false"
                  [value]="search()"
                  (input)="search.set(box.value)"
                  (keydown.enter)="$event.preventDefault()"
                />
              </label>
              <p class="visually-hidden" role="status">{{ searchText() }}</p>
              @if (visible().length) {
                <div class="list">
                  <label class="row check-row">
                    <input
                      type="checkbox"
                      [checked]="areAllChosen(visible())"
                      [indeterminate]="areSomeChosen(visible())"
                      (change)="toggle(visible())"
                    />
                    <span class="lines label-main">Seleccionar todas</span>
                    <span class="label-sub">{{ visible().length }}</span>
                  </label>
                </div>
              }
              @for (account of shown(); track account.name) {
                @if (account.packages; as packages) {
                  <div class="list" role="group" [attr.aria-label]="account.name">
                    <label class="row check-row">
                      <input
                        type="checkbox"
                        [checked]="areAllChosen(packages)"
                        [indeterminate]="areSomeChosen(packages)"
                        (change)="toggle(packages)"
                      />
                      <span class="lines label-main">{{ account.name }}</span>
                      <span class="label-sub">{{ packages.length }}</span>
                    </label>
                    @for (name of packages; track name) {
                      <label class="row check-row">
                        <input
                          type="checkbox"
                          [checked]="chosen().has(name)"
                          (change)="toggle([name])"
                        />
                        <span class="lines package-name">{{ name }}</span>
                      </label>
                    }
                  </div>
                } @else {
                  <div class="list">
                    <div class="row">
                      <span class="tile"><nx-icon name="package" [size]="19" /></span>
                      <span class="lines">
                        <span class="label-main">{{ account.name }}</span>
                        <span class="label-sub bad-text">Sin respuesta</span>
                      </span>
                      <button
                        class="button ghost"
                        type="button"
                        [disabled]="reloading()"
                        [attr.aria-label]="'Reintentar ' + account.name"
                        (click)="reload()"
                      >
                        @if (reloading()) {
                          <nx-icon name="spinner" [size]="18" />
                        }
                        Reintentar
                      </button>
                    </div>
                  </div>
                }
              } @empty {
                <div class="empty small">
                  <span class="emblem accent"><nx-icon name="search" [size]="32" /></span>
                  <h2>Sin resultados</h2>
                </div>
              }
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
          <div class="column" role="status" aria-label="Cargando librerías" aria-busy="true">
            <span class="skeleton control"></span>
            @for (rows of loadingCards; track $index) {
              <div class="list">
                @for (width of rows; track $index) {
                  <div class="row check-row">
                    <span class="skeleton check"></span>
                    <span class="skeleton text" [style.width.%]="width"></span>
                  </div>
                }
              </div>
            }
          </div>
        }
        @if (!found.failure() && (!found.value() || found.value()?.accounts?.length)) {
          <ng-container foot>
            @if (adding()) {
              <button class="button primary" type="button" disabled aria-busy="true">
                <nx-icon name="spinner" [size]="18" />
                Añadiendo
              </button>
            } @else if (statuses()) {
              <button class="button primary" type="button" (click)="finish()">Terminar</button>
            } @else {
              <button class="button primary" type="submit" [disabled]="!names().length">
                Añadir {{ names().length || '' }}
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
  protected readonly loadingCards = [[35], [35, 60, 50, 55], [35, 60, 50, 55, 45]];
  protected readonly search = signal('');
  protected readonly reloading = signal(false);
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
    if (!connections.find(({ provider }) => provider === 'npm')?.account) {
      return { connected: false, accounts: [] };
    }
    const present = new Set(project.components.map((component) => component.package));
    const answers = await this.api.get<{ account: string; packages: string[] | null }[]>(
      '/connections/npm/packages',
    );
    const accounts = answers
      .map(({ account, packages }) => ({
        name: account,
        packages: packages?.filter((name) => !present.has(name)) ?? null,
      }))
      .filter(({ packages }) => packages?.length !== 0);
    return { connected: true, accounts };
  });
  protected readonly failureText = computed(() => problemText(this.found.failure(), 'npm'));
  protected readonly shown = computed(() => {
    const accounts: Account[] = this.found.value()?.accounts ?? [];
    const wanted = plain(this.search());
    if (!wanted) return accounts;
    return accounts
      .map(({ name, packages }) => ({
        name,
        packages: packages?.filter((candidate) => plain(candidate).includes(wanted)) ?? null,
      }))
      .filter(({ packages }) => packages?.length !== 0);
  });
  protected readonly visible = computed(() =>
    this.shown().flatMap(({ packages }) => packages ?? []),
  );
  protected readonly searchText = computed(() => {
    if (!plain(this.search())) return '';
    return this.visible().length
      ? plural(this.visible().length, 'librería', 'librerías')
      : 'Sin resultados';
  });
  protected readonly names = computed(() =>
    (this.found.value()?.accounts ?? [])
      .flatMap(({ packages }) => packages ?? [])
      .filter((name) => this.chosen().has(name)),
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

  protected areAllChosen(packages: string[]) {
    return packages.every((name) => this.chosen().has(name));
  }

  protected areSomeChosen(packages: string[]) {
    return !this.areAllChosen(packages) && packages.some((name) => this.chosen().has(name));
  }

  protected toggle(packages: string[]) {
    const chosen = new Set(this.chosen());
    const removing = this.areAllChosen(packages);
    for (const name of packages) {
      if (removing) chosen.delete(name);
      else chosen.add(name);
    }
    this.chosen.set(chosen);
  }

  protected async reload() {
    this.reloading.set(true);
    await this.found.load();
    this.reloading.set(false);
  }

  protected async add() {
    if (this.adding() || !this.names().length) return;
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
    if (this.left || this.done() < this.names().length) return;
    await this.finish();
  }
}
