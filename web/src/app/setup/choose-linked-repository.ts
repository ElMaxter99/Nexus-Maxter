import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Api } from '../core/api';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { Choice } from './choice';
import { Disconnected } from './disconnected';
import { Draft } from './draft';
import { GitHubAccess } from './github-access';
import { isDisconnected, providerText } from './provider-text';
import { type Repository, repositoryDetail, shortName } from './setup';
import { SetupStep } from './setup-step';

type VercelProject = { name: string; repository: string | null };

const FEW = 3;
const PAGE = 20;

@Component({
  selector: 'nx-choose-linked-repository',
  imports: [Choice, Disconnected, Field, GitHubAccess, Icon, LoadError, Note, SetupStep],
  template: `
    <nx-setup-step [step]="1" [total]="2">
      @if (draft.repositories.failure(); as failure) {
        @if (isDisconnected(failure)) {
          <nx-disconnected provider="github" />
        } @else {
          <nx-load-error [text]="providerText(failure)" (retry)="draft.repositories.load()" />
        }
      } @else if (isDisconnected(projects.failure())) {
        <nx-disconnected provider="vercel" />
      } @else {
        <div class="column choices">
          <nx-field label="Repositorio" placeholder="Buscar" [(value)]="search" />
        </div>
        @if (projects.failure(); as failure) {
          <nx-note kind="bad">
            {{ providerText(failure, 'Vercel') }}
            <button action class="button" type="button" (click)="projects.load()">Reintentar</button>
          </nx-note>
        }
        @if (loading()) {
          @for (section of sections; track section.title) {
            <section class="column choices" aria-busy="true">
              <h2>{{ section.title }}</h2>
              @for (row of section.rows; track row) {
                <div class="option">
                  <span class="skeleton tile large"></span>
                  <span class="lines stack tight">
                    <span class="skeleton text"></span>
                    <span class="skeleton text short"></span>
                  </span>
                </div>
              }
            </section>
          }
        } @else if (found().length) {
          <div class="repositories" role="radiogroup" aria-label="Repositorio">
            @if (linked().length) {
              <section class="column choices">
                <div class="section-head">
                  <h2>Enlazados con Vercel</h2>
                  <span>{{ linked().length }}</span>
                </div>
                @for (repository of linked(); track repository.name) {
                  <nx-choice
                    group="repository"
                    icon="globe"
                    [label]="shortName(repository.name)"
                    detailIcon="triangle"
                    [detail]="projectsOf(repository)"
                    [checked]="repository.name === draft.repository()?.name"
                    (chosen)="draft.choose(repository)"
                  />
                }
              </section>
            }
            @if (others().length) {
              <section class="column choices">
                <div class="section-head">
                  <h2>{{ projects.value() ? 'Otros repositorios' : 'Repositorios' }}</h2>
                  <span>{{ others().length }}</span>
                </div>
                @for (repository of others().slice(0, shown()); track repository.name) {
                  <nx-choice
                    group="repository"
                    icon="git"
                    [label]="shortName(repository.name)"
                    [detail]="repositoryDetail(repository)"
                    [checked]="repository.name === draft.repository()?.name"
                    (chosen)="draft.choose(repository)"
                  />
                }
                @if (shown() < others().length) {
                  <button class="button more" type="button" (click)="showMore()">Mostrar más</button>
                }
              </section>
            }
          </div>
        } @else {
          <div class="empty" role="status">
            <span class="emblem accent"><nx-icon name="search" [size]="32" /></span>
            <h2>Sin resultados</h2>
            @if (search()) {
              <button class="button" type="button" (click)="search.set('')">Borrar búsqueda</button>
            } @else {
              <nx-github-access>Elegir repositorios en GitHub</nx-github-access>
            }
          </div>
        }
      }
      @if (!draft.repositories.failure() && !isDisconnected(projects.failure())) {
        <button
          foot
          class="button primary"
          type="button"
          [disabled]="!chosenIsFound()"
          (click)="draft.open(2)"
        >
          Siguiente
        </button>
      }
    </nx-setup-step>
  `,
})
export class ChooseLinkedRepository {
  private readonly api = inject(Api);
  protected readonly draft = inject(Draft);
  protected readonly projects = createLoader(() =>
    this.api.get<VercelProject[]>('/connections/vercel/projects'),
  );
  protected readonly search = signal('');
  private readonly extra = signal(0);
  protected readonly shortName = shortName;
  protected readonly repositoryDetail = repositoryDetail;
  protected readonly providerText = providerText;
  protected readonly isDisconnected = isDisconnected;
  protected readonly sections = [
    { title: 'Enlazados con Vercel', rows: [1, 2] },
    { title: 'Otros repositorios', rows: [1, 2, 3] },
  ];

  protected readonly loading = computed(
    () => !this.draft.repositories.value() || !(this.projects.value() || this.projects.failure()),
  );

  private readonly projectNames = computed(() => {
    const names = new Map<string, string[]>();
    for (const { name, repository } of this.projects.value() ?? []) {
      const key = repository?.toLowerCase();
      if (key) names.set(key, [...(names.get(key) ?? []), name]);
    }
    return names;
  });

  protected readonly found = computed(() => {
    const search = this.search().trim().toLowerCase();
    return (this.draft.repositories.value() ?? []).filter((repository) =>
      [repository.name, this.projectsOf(repository)].some((text) =>
        text.toLowerCase().includes(search),
      ),
    );
  });
  protected readonly linked = computed(() => this.found().filter((one) => this.projectsOf(one)));
  protected readonly others = computed(() => this.found().filter((one) => !this.projectsOf(one)));

  protected readonly chosenIsFound = computed(
    () =>
      !this.loading() && this.found().some(({ name }) => name === this.draft.repository()?.name),
  );
  protected readonly shown = computed(() => {
    const chosen = this.others().findIndex(({ name }) => name === this.draft.repository()?.name);
    const first = this.linked().length && !this.search() ? FEW : PAGE;
    return Math.max(first + this.extra(), chosen + 1);
  });

  constructor() {
    effect(() => {
      const [first] = this.loading() ? [] : this.linked();
      if (first && !untracked(this.draft.repository)) this.draft.choose(first);
    });
  }

  protected projectsOf(repository: Repository) {
    return this.projectNames().get(repository.name.toLowerCase())?.join(' · ') ?? '';
  }

  protected showMore() {
    this.extra.update((extra) => extra + PAGE);
  }
}
