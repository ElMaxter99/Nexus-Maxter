import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api, ApiProblem } from '../core/api';
import { SessionStore } from '../core/session';
import { Chrome } from '../shell/chrome';
import { Page } from '../shell/page';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';
import { TargetIcon } from '../ui/target-icon';
import { Toggle } from '../ui/toggle';
import { type Check, CheckList } from './check-list';
import { Creating, PullRequestOpened } from './creating';
import { FileList } from './file-list';
import { GitHubAccess } from './github-access';
import { lacksPermission, providerText } from './provider-text';
import { PullRequestTask } from './pull-request-task';
import { SecretList } from './secret-list';
import {
  obstacleText,
  type Preview,
  requirements,
  type SetupRequest,
  type TemplateTarget,
  takenOver,
  targetNames,
} from './setup';

type ComponentSetup = {
  component: { id: string; projectId: string; name: string };
  repository: string;
  defaultBranch: string;
  template: { id: TemplateTarget; version: number };
  version: string | null;
  settings: Record<string, unknown>;
};

@Component({
  imports: [
    CheckList,
    Creating,
    FileList,
    GitHubAccess,
    Icon,
    LoadError,
    Note,
    Page,
    PullRequestOpened,
    RouterLink,
    SecretList,
    SubmitButton,
    TargetIcon,
    Toggle,
  ],
  host: { class: 'narrow' },
  template: `
    <nx-page heading="Actualizar workflows" [back]="locked() ? undefined : back()" [task]="true">
      @if (opened()) {
        <nx-pull-request-opened [task]="task" [projectId]="setup.value()?.component.projectId ?? ''" />
      } @else if (task.started()) {
        <nx-creating [task]="task" />
      } @else if (failure(); as failure) {
        <nx-load-error [text]="providerText(failure)" (retry)="retry()" />
      } @else if (setup.value(); as setup) {
        @if (setup.template.id === 'npm') {
          <div class="card">
            <div class="identity-row">
              <nx-target-icon target="npm" />
              <span class="lines">
                <span class="label-main">{{ setup.component.name }}</span>
                @if (setup.version) {
                  <span class="label-sub">{{ setup.version }}</span>
                }
              </span>
            </div>
            <nx-toggle
              label="Aprobar en npm"
              [checked]="approval()"
              (checkedChange)="setApproval($event)"
              [disabled]="updating()"
            />
          </div>
        } @else {
          <div class="note run">
            <nx-icon [name]="setup.template.id === 'mobile' ? 'phone' : 'server'" [weight]="2" />
            {{ names[setup.template.id] }} · Versión {{ setup.template.version }}
          </div>
        }
        @if (preview(); as preview) {
          @if (obstacles().length) {
            @for (obstacle of obstacles(); track obstacle) {
              <nx-note kind="bad">{{ obstacle }}</nx-note>
            }
            <nx-check-list [checks]="requirements()" />
          } @else {
            @if (missingSecrets().length) {
              <section class="column">
                <h2>Secretos</h2>
                <nx-secret-list
                  [repository]="setup.repository"
                  [secrets]="missingSecrets()"
                  (saved)="refresh()"
                />
              </section>
            }
            <section class="column">
              <h2>Archivos</h2>
              <nx-file-list
                [files]="preview.files"
                [disabled]="updating()"
                (decided)="decide($event)"
              />
            </section>
          }
        }
      } @else {
        <span class="skeleton control" aria-busy="true"></span>
        <span class="skeleton half-block"></span>
      }

      <ng-container ngProjectAs="[foot]">
        @if (task.failure(); as failure) {
          @if (lacksPermission(failure)) {
            <nx-github-access [primary]="true">Dar permiso</nx-github-access>
          }
          <button
            class="button"
            [class.primary]="!lacksPermission(failure)"
            type="button"
            (click)="create()"
          >
            Reintentar
          </button>
        } @else if (!opened()) {
          @if (!task.running()) {
            <a class="button wide-only" [routerLink]="back().path">Atrás</a>
          }
          @if (obstacles().length) {
            <button class="button primary" type="button" (click)="refresh()">
              <nx-icon name="retry" [size]="18" />
              Volver a comprobar
            </button>
          } @else {
            <button
              nxSubmit
              type="button"
              busyLabel="Creando PR"
              [busy]="task.running()"
              [disabled]="!ready()"
              (click)="create()"
            >
              Crear PR
            </button>
          }
        }
      </ng-container>
    </nx-page>
  `,
})
export class UpdateWorkflows {
  private readonly api = inject(Api);
  private readonly session = inject(SessionStore);
  readonly id = input.required<string>();
  protected readonly task = new PullRequestTask();
  protected readonly names = targetNames;
  protected readonly lacksPermission = lacksPermission;
  protected readonly providerText = providerText;
  protected readonly approval = signal(true);
  protected readonly updating = signal(false);
  private readonly replaced = signal<string[]>([]);

  protected readonly preview = signal<Preview | undefined>(undefined);
  protected readonly setup = createLoader(async () => {
    const setup = await this.api.get<ComponentSetup>(`/setup/components/${this.id()}`);
    this.approval.set(setup.settings['approval'] !== false);
    this.replaced.set([]);
    const preview = await this.read(setup);
    this.replaced.set(takenOver(preview));
    this.preview.set(this.replaced().length ? await this.read(setup) : preview);
    return setup;
  });
  private readonly refreshFailure = signal<unknown>(undefined);
  protected readonly failure = computed(() => this.setup.failure() ?? this.refreshFailure());

  protected readonly back = computed(() => {
    const setup = this.setup.value();
    return setup?.template.id === 'npm'
      ? { path: `/libraries/${this.id()}/settings`, label: `Ajustes de ${setup.component.name}` }
      : { path: `/components/${this.id()}`, label: setup?.component.name ?? 'Componente' };
  });
  protected readonly opened = computed(
    () => this.task.phase() === 'done' && this.task.pullRequest() !== null,
  );
  protected readonly locked = computed(() => this.task.running() || this.opened());

  protected readonly obstacles = computed(() =>
    (this.preview()?.obstacles ?? []).map((obstacle) =>
      obstacleText(obstacle, this.setup.value()?.defaultBranch ?? ''),
    ),
  );
  protected readonly requirements = computed<Check[]>(() => {
    const target = this.setup.value()?.template.id;
    const preview = this.preview();
    if (!target || !preview) return [];
    return requirements(target, { obstacles: preview.obstacles }).map(({ label, met }) => ({
      label,
      state: met ? 'ok' : 'bad',
    }));
  });
  protected readonly missingSecrets = computed(() =>
    (this.preview()?.secrets ?? []).filter(({ saved }) => !saved),
  );
  protected readonly ready = computed(
    () =>
      !this.updating() &&
      this.missingSecrets().length === 0 &&
      (this.preview()?.files.some(({ written }) => written) ?? false),
  );

  protected setApproval(approval: boolean) {
    this.approval.set(approval);
    return this.refresh();
  }

  protected decide({ path, replace }: { path: string; replace: boolean }) {
    this.replaced.update((paths) => [
      ...paths.filter((candidate) => candidate !== path),
      ...(replace ? [path] : []),
    ]);
    return this.refresh();
  }

  protected retry() {
    this.refreshFailure.set(undefined);
    return this.setup.load();
  }

  protected async refresh() {
    const setup = this.setup.value();
    if (!setup || this.updating()) return;
    this.updating.set(true);
    try {
      this.preview.set(await this.read(setup));
    } catch (error) {
      if (error instanceof ApiProblem && error.code === 'signedOut') await this.session.forget();
      else this.refreshFailure.set(error);
    } finally {
      this.updating.set(false);
    }
  }

  protected async create() {
    const setup = this.setup.value();
    if (setup) await this.task.run(this.request(setup));
  }

  constructor() {
    const chrome = inject(Chrome);
    effect((onCleanup) => {
      chrome.section.set(this.setup.value()?.template.id === 'npm' ? '/libraries' : undefined);
      onCleanup(() => chrome.section.set(undefined));
    });
  }

  private read(setup: ComponentSetup) {
    return this.api.post<Preview>('/setup/preview', this.request(setup));
  }

  private request({ repository, template, settings }: ComponentSetup): SetupRequest {
    return {
      repository,
      template: template.id,
      settings: template.id === 'npm' ? { approval: this.approval() } : settings,
      replace: this.replaced(),
    };
  }
}
