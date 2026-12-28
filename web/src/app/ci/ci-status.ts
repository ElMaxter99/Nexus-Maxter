import { Component, computed, inject, input, signal } from '@angular/core';
import { Dot } from '../deploy/dot';
import { shortCommit } from '../deploy/wording';
import { Dialog } from '../ui/dialog';
import { Icon } from '../ui/icon';
import {
  type CiRun,
  expectedTime,
  isActive,
  progressOf,
  retryableJobs,
  stateDots,
  stateTexts,
} from './ci';
import { CiJobs } from './ci-jobs';
import { CiWatch } from './ci-watch';

const fallbackTexts = {
  passed: 'CI en verde',
  failed: 'La CI ha fallado',
  running: 'CI en curso',
  none: 'CI en curso',
} as const;

@Component({
  selector: 'nx-ci-status',
  imports: [CiJobs, Dialog, Dot, Icon],
  template: `
    @if (known() === 'passed') {
      <div class="ci-line">
        <nx-dot status="passed" />
        <span class="lines">CI en verde</span>
        @if (view(); as run) {
          <span class="phase-status">{{ run.progress.elapsed }}</span>
        }
      </div>
    } @else if (view(); as run) {
      <div class="ci" [class.late]="run.progress.state === 'late'">
        <div class="ci-heading">
          <nx-dot [status]="stateDots[run.progress.state]" />
          <span class="lines">
            <strong class="label-main" role="status">{{ stateTexts[run.progress.state] }}</strong>
            @if (run.title) {
              <span class="label-sub muted">{{ run.title }}</span>
            }
            <span class="label-sub muted mono">
              @if (run.branch) {
                {{ run.branch }} ·
              }
              {{ shortCommit(run.commit) }}
            </span>
          </span>
        </div>
        <div class="ci-time">
          @if (run.progress.percent !== null) {
            <div
              class="progress accent"
              role="progressbar"
              aria-label="Progreso de la CI"
              aria-valuemin="0"
              aria-valuemax="100"
              [attr.aria-valuenow]="run.progress.percent"
            >
              <span [style.width.%]="run.progress.percent"></span>
            </div>
          }
          <div class="progress-status">
            <span>{{ run.progress.elapsed }}</span>
            <span class="muted ci-left">{{ run.progress.left }}</span>
          </div>
        </div>
        @if (run.jobs.length) {
          <nx-ci-jobs [run]="run" />
        }
        <div class="actions ci-actions">
          @if (run.isCuttable && isActive(run)) {
            <button
              class="button"
              type="button"
              [disabled]="watch.isCutting(run.id)"
              (click)="cutting.set(run)"
            >
              <nx-icon [name]="watch.isCutting(run.id) ? 'spinner' : 'stop'" [size]="18" />
              {{ watch.isCutting(run.id) ? 'Cortando' : 'Cortar CI' }}
            </button>
          } @else if (run.isCuttable) {
            @let repeating = watch.repeating(run.id);
            @if (run.unfinished > 1) {
              <button
                class="button"
                type="button"
                [disabled]="!!repeating"
                (click)="watch.retry(run, 'unfinished')"
              >
                <nx-icon [name]="repeating === 'unfinished' ? 'spinner' : 'reload'" [size]="18" />
                Repetir {{ run.unfinished }} trabajos
              </button>
            }
            <button
              class="button"
              type="button"
              [class.ghost]="run.unfinished > 1"
              [disabled]="!!repeating"
              (click)="watch.retry(run)"
            >
              @if (repeating === 'all') {
                <nx-icon name="spinner" [size]="18" />
              } @else if (run.unfinished < 2) {
                <nx-icon name="reload" [size]="18" />
              }
              Repetir todo
            </button>
          }
          <a class="button ghost" [href]="run.url" target="_blank" rel="noopener">
            <nx-icon name="external" [size]="18" />
            Ver en GitHub
          </a>
        </div>
      </div>
    } @else if (watch.loaded() || watch.failed()) {
      <div class="ci-line">
        <nx-dot [status]="known() === 'none' ? 'running' : known()" />
        <span class="lines">{{ fallbackTexts[known()] }}</span>
      </div>
    } @else {
      <div class="ci" role="status" aria-label="Cargando la CI">
        <div class="ci-heading">
          <span class="skeleton check"></span>
          <span class="lines stack tight">
            <span class="skeleton text short"></span>
            <span class="skeleton text"></span>
          </span>
        </div>
        <span class="skeleton ci-bar"></span>
        <span class="skeleton text"></span>
        <span class="skeleton text"></span>
        <span class="skeleton text"></span>
      </div>
    }
    @if (cutting(); as run) {
      <nx-dialog [label]="'¿Cortar la CI de ' + run.branch + '?'" (closed)="cutting.set(null)">
        <div class="stack">
          <h2>¿Cortar la CI de {{ run.branch }}?</h2>
          <p class="muted">Sin ella en verde no se puede crear {{ version() }}.</p>
          <div class="actions">
            <button class="button" type="button" (click)="cutting.set(null)">Cancelar</button>
            <button class="button danger grow" type="button" (click)="cut(run)">Cortar CI</button>
          </div>
        </div>
      </nx-dialog>
    }
  `,
})
export class CiStatus {
  readonly known = input.required<keyof typeof fallbackTexts>();
  readonly version = input.required<string>();
  protected readonly watch = inject(CiWatch);
  protected readonly cutting = signal<CiRun | null>(null);
  protected readonly stateDots = stateDots;
  protected readonly stateTexts = stateTexts;
  protected readonly fallbackTexts = fallbackTexts;
  protected readonly shortCommit = shortCommit;
  protected readonly isActive = isActive;

  protected readonly view = computed(() => {
    const run = this.watch.current();
    if (!run) return null;
    return {
      ...run,
      progress: progressOf(run, expectedTime(run, this.watch.usual()), this.watch.now()),
      unfinished: retryableJobs(run).length,
    };
  });

  protected cut(run: CiRun) {
    this.cutting.set(null);
    void this.watch.cut(run);
  }
}
