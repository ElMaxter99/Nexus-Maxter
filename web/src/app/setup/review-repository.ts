import { Component, computed, inject } from '@angular/core';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { Note } from '../ui/note';
import { type Check, CheckList } from './check-list';
import { Choice } from './choice';
import { Draft, type SelfManagedTarget } from './draft';
import { FileList } from './file-list';
import { GitHubAccess } from './github-access';
import { lacksPermission, providerText } from './provider-text';
import { obstacleText, requirements } from './setup';
import { SetupStep } from './setup-step';
import { WorkflowList } from './workflow-list';

const count = (amount: number, one: string, many: string) =>
  `${amount} ${amount === 1 ? one : many}`;

@Component({
  selector: 'nx-review-repository',
  imports: [
    Choice,
    CheckList,
    FileList,
    GitHubAccess,
    Icon,
    LoadError,
    Note,
    SetupStep,
    WorkflowList,
  ],
  template: `
    <nx-setup-step [step]="2" [total]="4">
      @if (draft.review(); as review) {
        @if (blocked()) {
          @for (obstacle of obstacles(); track obstacle) {
            <nx-note kind="bad">{{ obstacle }}</nx-note>
          }
          <nx-check-list [checks]="requirements()" />
        } @else {
          <div class="columns">
            @if (review.inspection.workflows.length) {
              <section class="column">
                <h2 id="deployment">Despliegue</h2>
                <div class="column choices" role="radiogroup" aria-labelledby="deployment">
                  <nx-choice
                    group="source"
                    icon="branch"
                    label="Usar los actuales"
                    [detail]="currentDetail()"
                    [checkInTile]="true"
                    [checked]="draft.source() === 'current'"
                    (chosen)="draft.use('current')"
                  />
                  <nx-choice
                    group="source"
                    icon="branch"
                    label="Usar la plantilla"
                    [detail]="obstacles()[0] ?? templateDetail()"
                    [checkInTile]="true"
                    [disabled]="obstacles().length > 0"
                    [checked]="draft.source() === 'template'"
                    (chosen)="draft.use('template')"
                  />
                </div>
              </section>
            }
            <section class="column">
              @if (draft.source() === 'current' && draft.currentEnvironments()) {
                <h2>Workflows</h2>
                <nx-workflow-list [workflows]="review.inspection.environments" />
              } @else if (draft.source() === 'template') {
                <h2>Archivos</h2>
                <nx-file-list [files]="touched()" [fixed]="true" />
              }
            </section>
          </div>
        }
      } @else {
        @if (failure(); as failure) {
          @if (lacksPermission(failure)) {
            <nx-note kind="bad">Falta permiso para leer el repositorio</nx-note>
            <nx-check-list [checks]="progress()" />
          } @else {
            <nx-load-error [text]="providerText(failure)" (retry)="draft.retryReview()" />
          }
        } @else {
          <nx-check-list aria-live="polite" [checks]="progress()" />
        }
      }

      <ng-container ngProjectAs="[foot]">
        @if (lacksPermission(failure())) {
          <nx-github-access [primary]="true">Dar permiso</nx-github-access>
          <button class="button" type="button" (click)="draft.retryReview()">Reintentar</button>
        } @else if (blocked() && isPublic()) {
          <button class="button primary" type="button" (click)="draft.open(1)">Elegir otro</button>
        } @else if (blocked()) {
          <button class="button primary" type="button" (click)="draft.retryReview()">
            <nx-icon name="retry" [size]="18" />
            Volver a comprobar
          </button>
        } @else {
          <button
            class="button primary"
            type="button"
            [disabled]="!draft.reviewPassed()"
            (click)="draft.open(3)"
          >
            Siguiente
          </button>
        }
      </ng-container>
    </nx-setup-step>
  `,
})
export class ReviewRepository {
  protected readonly draft = inject(Draft);
  protected readonly failure = this.draft.reviewFailure;
  protected readonly lacksPermission = lacksPermission;
  protected readonly providerText = providerText;

  protected readonly progress = computed<Check[]>(() => {
    const read = this.draft.details() !== undefined;
    const permissions = read ? 'ok' : this.failure() ? 'bad' : 'run';
    const reading = !read ? 'todo' : this.failure() ? 'bad' : 'run';
    return [
      { label: 'Permisos', state: permissions },
      { label: 'Archivos', state: reading },
      { label: 'Workflows', state: reading },
    ];
  });

  protected readonly obstacles = computed(() => {
    const inspection = this.draft.review()?.inspection;
    return (inspection?.obstacles ?? []).map((obstacle) =>
      obstacleText(obstacle, inspection?.defaultBranch ?? ''),
    );
  });

  protected readonly blocked = computed(
    () => this.obstacles().length > 0 && !this.draft.review()?.inspection.workflows.length,
  );
  protected readonly isPublic = computed(
    () =>
      this.draft.review()?.inspection.obstacles.some(({ code }) => code === 'publicRepository') ??
      false,
  );

  protected readonly requirements = computed<Check[]>(() => {
    const inspection = this.draft.review()?.inspection;
    if (!inspection) return [];
    return requirements(this.draft.target() as SelfManagedTarget, inspection).map(
      ({ label, met }) => ({ label, state: met ? 'ok' : 'bad' }),
    );
  });

  protected readonly touched = computed(() => {
    const replaced = this.draft.replaced();
    return (this.draft.review()?.preview.files ?? [])
      .map((file) => ({ ...file, written: file.written || replaced.includes(file.path) }))
      .filter(({ written, state }) => written || state === 'edited');
  });

  protected readonly currentDetail = computed(() =>
    count(this.draft.review()?.inspection.workflows.length ?? 0, 'workflow', 'workflows'),
  );

  protected readonly templateDetail = computed(() => {
    const replaced = this.touched().filter(({ state }) => state !== 'new').length;
    return replaced
      ? `Sustituye ${count(replaced, 'archivo', 'archivos')}`
      : count(this.touched().length, 'archivo', 'archivos');
  });

  constructor() {
    void this.draft.startReview();
  }
}
