import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { Attempt } from '../access/attempt';
import { Api, ApiProblem } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { EnvironmentTag } from '../ui/environment-tag';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { SelectField } from '../ui/select-field';
import { SubmitButton } from '../ui/submit-button';
import { Choice } from './choice';
import { Disconnected } from './disconnected';
import { Draft } from './draft';
import { isDisconnected, providerText } from './provider-text';
import type { RepositoryDetails } from './setup';
import { shortName } from './setup';
import { SetupStep } from './setup-step';

type Resource = { id: string; name: string; repository: string | null; branch: string | null };
type VercelProject = Omit<Resource, 'branch'> & { productionBranch: string | null };

const texts = {
  vercel: {
    name: 'Vercel',
    icon: 'globe',
    heading: 'Proyecto de Vercel',
    none: 'Sin proyectos en Vercel',
    url: 'https://vercel.com/new',
  },
  render: {
    name: 'Render',
    icon: 'cloud',
    heading: 'Servicio de Render',
    none: 'Sin servicios en Render',
    url: 'https://dashboard.render.com',
  },
} as const;

@Component({
  selector: 'nx-choose-provider',
  imports: [
    Choice,
    Disconnected,
    EnvironmentTag,
    Field,
    Icon,
    LoadError,
    Note,
    SelectField,
    SetupStep,
    SubmitButton,
  ],
  template: `
    <form (submit)="$event.preventDefault(); add()">
      <nx-setup-step
        [step]="provider() === 'vercel' ? 2 : 1"
        [total]="provider() === 'vercel' ? 2 : 1"
        [locked]="attempt.busy()"
        [failing]="!!failure()"
      >
        @if (resources.failure(); as failure) {
          @if (isDisconnected(failure)) {
            <nx-disconnected [provider]="provider()" />
          } @else {
            <nx-load-error [text]="providerText(failure, text().name)" (retry)="resources.load()" />
          }
        } @else if (resources.value()?.length === 0) {
          <div class="empty">
            <span class="emblem accent"><nx-icon [name]="text().icon" [size]="32" /></span>
            <h2>{{ text().none }}</h2>
            <a class="button" [href]="text().url" target="_blank" rel="noopener">
              <nx-icon name="external" [size]="18" />
              Abrir {{ text().name }}
            </a>
          </div>
        } @else {
          @if (failure(); as failure) {
            <nx-note kind="bad">{{ failure }}</nx-note>
          }
          @if (resources.value(); as found) {
            <nx-field
              label="Nombre"
              [value]="name()"
              (valueChange)="rename($event)"
              [error]="nameError()"
              [disabled]="attempt.busy()"
            />
            <section class="column choices">
              <h2 id="resources">{{ text().heading }}</h2>
              <div class="column choices" role="radiogroup" aria-labelledby="resources">
                @for (resource of found; track resource.id) {
                  <nx-choice
                    group="resource"
                    [icon]="text().icon"
                    [label]="resource.name"
                    [detail]="resource.repository ? shortName(resource.repository) : undefined"
                    [checked]="resource.id === chosen()?.id"
                    [disabled]="attempt.busy()"
                    (chosen)="choose(resource)"
                  />
                }
              </div>
            </section>
            @if (chosen(); as resource) {
              <section class="column choices">
                <h2>Entornos</h2>
                <ul class="list">
                  @if (provider() === 'vercel') {
                    <li class="branch-row">
                      <nx-environment-tag name="pro" />
                      <nx-select-field
                        label="Rama"
                        [options]="productionBranches()"
                        [(value)]="production"
                        [disabled]="attempt.busy()"
                      />
                    </li>
                    <li class="branch-row">
                      <nx-environment-tag name="pre" />
                      <nx-select-field
                        label="Rama"
                        [options]="previewBranches()"
                        [(value)]="previews"
                        [disabled]="attempt.busy()"
                      />
                    </li>
                  } @else {
                    <li class="row">
                      <nx-environment-tag name="pro" />
                      <span class="lines">
                        <span class="label-sub">Rama</span>
                        <span class="file-name mono">{{ resource.branch }}</span>
                      </span>
                    </li>
                  }
                </ul>
              </section>
            }
          } @else {
            <div class="column choices" aria-busy="true">
              <h2>{{ text().heading }}</h2>
              @for (row of [1, 2]; track row) {
                <div class="option">
                  <span class="skeleton tile large"></span>
                  <span class="lines stack tight">
                    <span class="skeleton text"></span>
                    <span class="skeleton text short"></span>
                  </span>
                </div>
              }
            </div>
          }
        }
        @if (!resources.failure() && resources.value()?.length !== 0) {
          <ng-container ngProjectAs="[foot]">
          <button
            nxSubmit
            busyLabel="Añadiendo"
            [busy]="attempt.busy()"
            [disabled]="!chosen() || !name().trim() || !!nameError()"
          >
            Añadir
          </button>
          @if (failure(); as problem) {
            @if (draft.next(); as next) {
              <button
                class="button"
                type="button"
                [disabled]="attempt.busy()"
                (click)="draft.skip(problem, name().trim())"
              >
                Seguir con {{ next.short }}
              </button>
            }
          }
          </ng-container>
        }
      </nx-setup-step>
    </form>
  `,
})
export class ChooseProvider {
  private readonly api = inject(Api);
  private readonly confirmation = inject(Confirmation);
  protected readonly draft = inject(Draft);
  readonly provider = input.required<'vercel' | 'render'>();
  protected readonly text = computed(() => texts[this.provider()]);
  protected readonly attempt = new Attempt();
  protected readonly failure = signal<string | undefined>(undefined);
  protected readonly isDisconnected = isDisconnected;
  protected readonly providerText = providerText;
  protected readonly shortName = shortName;
  private readonly branches = signal<string[]>([]);

  protected readonly resources = createLoader(async (): Promise<Resource[]> => {
    if (this.provider() === 'render')
      return this.api.get<Resource[]>('/connections/render/services');
    const repository = this.draft.repository();
    if (!repository) return [];
    const [projects, branches] = await Promise.all([
      this.api.get<VercelProject[]>('/connections/vercel/projects'),
      this.readBranches(repository.name),
    ]);
    this.branches.set(branches);
    return projects
      .filter((project) => project.repository?.toLowerCase() === repository.name.toLowerCase())
      .map(({ productionBranch, ...project }) => ({
        ...project,
        branch: productionBranch ?? repository.defaultBranch,
      }));
  });

  protected readonly chosen = linkedSignal<Resource[] | undefined, Resource | undefined>({
    source: this.resources.value,
    computation: (found) => found?.[0],
  });
  private readonly typedName = signal<string | undefined>(undefined);
  protected readonly name = computed(() => this.typedName() ?? this.chosen()?.name ?? '');
  protected readonly production = linkedSignal(() => this.chosen()?.branch ?? '');
  protected readonly previews = signal('');
  private readonly takenName = signal<string | undefined>(undefined);

  protected readonly nameError = computed(() => {
    const name = this.name().trim().toLowerCase();
    const names = this.draft.project.value()?.components.map((component) => component.name) ?? [];
    const taken = [...names, this.takenName() ?? ''].some((other) => other.toLowerCase() === name);
    return name && taken ? 'Ya hay un componente con ese nombre' : undefined;
  });

  protected readonly productionBranches = computed(() => {
    const branch = this.chosen()?.branch ?? '';
    return [{ value: branch, label: branch }];
  });
  protected readonly previewBranches = computed(() => [
    { value: '', label: 'Resto de ramas' },
    ...this.branches()
      .filter((branch) => branch !== this.production())
      .map((branch) => ({ value: branch, label: branch })),
  ]);

  protected rename(name: string) {
    this.typedName.set(name);
  }

  protected choose(resource: Resource) {
    this.chosen.set(resource);
    this.typedName.set(undefined);
  }

  protected async add() {
    const resource = this.chosen();
    const name = this.name().trim();
    if (!resource || !name || this.nameError()) return;
    this.failure.set(undefined);
    let confirmed = true;
    const added = await this.attempt.run(async () => {
      try {
        const outcome = await this.confirmation.guard(() =>
          this.api.post(`/projects/${this.draft.projectId}/components`, {
            target: this.provider(),
            name,
            externalId: resource.id,
            ...(this.provider() === 'vercel' && {
              environments: [
                { name: 'pro', branch: this.production() },
                { name: 'pre', branch: this.previews() || null },
              ],
            }),
          }),
        );
        confirmed = outcome !== cancelled;
      } catch (error) {
        if (error instanceof ApiProblem && error.code === 'nameTaken') this.takenName.set(name);
        else this.failure.set(providerText(error, this.text().name));
        throw error;
      }
    });
    if (!added || !confirmed) return;
    await this.draft.settle({ state: 'added', name });
  }

  /** Without them «Resto de ramas» still works, so a failure is not worth stopping for. */
  private async readBranches(repository: string) {
    const path = `/connections/github/repositories/${repository}`;
    const details = await this.api.get<RepositoryDetails>(path).catch(() => undefined);
    return details?.branches ?? [];
  }
}
