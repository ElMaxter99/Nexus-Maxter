import { Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Attempt } from '../access/attempt';
import { Api, ApiProblem } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { Toasts } from '../core/toasts';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';
import { Creating, PullRequestOpened } from './creating';
import { Draft } from './draft';
import { FileList } from './file-list';
import { GitHubAccess } from './github-access';
import { lacksPermission, providerText } from './provider-text';
import { PullRequestTask } from './pull-request-task';
import { SecretList } from './secret-list';
import type { Preview, Secret } from './setup';
import { SetupStep } from './setup-step';
import { WorkflowList } from './workflow-list';

@Component({
  selector: 'nx-finish-setup',
  imports: [
    Creating,
    FileList,
    GitHubAccess,
    LoadError,
    Note,
    PullRequestOpened,
    SecretList,
    SetupStep,
    SubmitButton,
    WorkflowList,
  ],
  template: `
    <nx-setup-step
      [step]="4"
      [total]="opened() ? 1 : 4"
      [locked]="task.running() || opened()"
    >
      @if (opened()) {
        <nx-pull-request-opened [task]="task" [projectId]="draft.projectId" />
      } @else if (task.started()) {
        <nx-creating [task]="task" />
      } @else if (preview.failure(); as failure) {
        <nx-load-error [text]="providerText(failure)" (retry)="preview.load()" />
      } @else {
        @if (failure(); as failure) {
          <nx-note kind="bad">{{ failure }}</nx-note>
        }
        <div class="columns" [attr.aria-busy]="!preview.value()">
          <section class="column">
            <h2>Secretos</h2>
            @if (preview.value()) {
              <nx-secret-list
                [repository]="repository"
                [secrets]="secrets()"
                (saved)="remember($event)"
              />
            } @else {
              <span class="skeleton half-block"></span>
            }
          </section>
          <section class="column">
            @if (current) {
              <h2>Workflows</h2>
              <nx-workflow-list [workflows]="draft.currentWorkflows()" />
            } @else {
              <h2>Archivos</h2>
              @if (preview.value(); as preview) {
                <nx-file-list
                  [files]="preview.files"
                  [disabled]="updating()"
                  (decided)="decide($event)"
                />
              } @else {
                <span class="skeleton block"></span>
              }
            }
          </section>
        </div>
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
          @if (current) {
            <button
              nxSubmit
              type="button"
              busyLabel="Añadiendo"
              [busy]="attempt.busy()"
              [disabled]="!preview.value()"
              (click)="add()"
            >
              Añadir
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
    </nx-setup-step>
  `,
})
export class FinishSetup {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);
  private readonly confirmation = inject(Confirmation);
  protected readonly draft = inject(Draft);
  protected readonly task = new PullRequestTask();
  protected readonly attempt = new Attempt();
  protected readonly current = this.draft.source() === 'current';
  protected readonly repository = this.draft.repository()?.name ?? '';
  protected readonly lacksPermission = lacksPermission;
  protected readonly providerText = providerText;
  protected readonly updating = signal(false);
  protected readonly failure = signal<string | undefined>(undefined);
  private readonly justSaved = signal<string[]>([]);

  protected readonly preview = createLoader(async (): Promise<Preview> => {
    if (this.current) {
      return { obstacles: [], files: [], secrets: this.usedSecrets(), environments: {} };
    }
    return this.api.post<Preview>('/setup/preview', this.draft.request());
  });

  protected readonly secrets = computed(() =>
    (this.preview.value()?.secrets ?? []).map((secret) => ({
      ...secret,
      saved: secret.saved || this.justSaved().includes(secret.name),
    })),
  );

  protected readonly ready = computed(() => {
    const preview = this.preview.value();
    return (
      preview !== undefined &&
      !this.updating() &&
      this.secrets().every(({ saved }) => saved) &&
      this.draft.included().every(({ name }) => preview.environments[name])
    );
  });

  protected readonly opened = computed(
    () => this.task.phase() === 'done' && this.task.pullRequest() !== null,
  );

  protected remember(name: string) {
    this.justSaved.update((names) => [...names, name]);
  }

  protected async decide({ path, replace }: { path: string; replace: boolean }) {
    this.updating.set(true);
    this.draft.replaced.update((paths) => [
      ...paths.filter((candidate) => candidate !== path),
      ...(replace ? [path] : []),
    ]);
    await this.preview.load();
    this.updating.set(false);
  }

  protected async create() {
    const finish = (workflows: Preview['environments']) => this.draft.addComponent(workflows);
    await this.task.run(this.draft.request(), finish);
    if (this.task.phase() === 'done' && !this.opened()) await this.leave();
  }

  protected async add() {
    this.failure.set(undefined);
    let confirmed = true;
    const added = await this.attempt.run(async () => {
      try {
        const outcome = await this.confirmation.guard(() =>
          this.draft.addComponent(this.draft.currentWorkflows()),
        );
        confirmed = outcome !== cancelled;
      } catch (error) {
        const taken = error instanceof ApiProblem && error.code === 'nameTaken';
        this.failure.set(taken ? 'Ya hay un componente con ese nombre' : providerText(error));
        throw error;
      }
    });
    if (added && confirmed) await this.leave();
  }

  private async leave() {
    await this.router.navigateByUrl(`/projects/${this.draft.projectId}`);
    this.toasts.show(`${this.draft.name().trim()} añadido`);
  }

  private usedSecrets(): Secret[] {
    const inspection = this.draft.review()?.inspection;
    const files = Object.values(this.draft.currentWorkflows()).map(({ file }) => file);
    const names = (inspection?.workflows ?? [])
      .filter(({ file }) => files.includes(file))
      .flatMap(({ secrets }) => secrets);
    return [...new Set(names)].map((name) => ({
      name,
      environment: null,
      saved: inspection?.savedSecrets.includes(name) ?? false,
    }));
  }
}
