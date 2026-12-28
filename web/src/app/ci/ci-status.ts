import { Component, computed, inject, input, signal } from '@angular/core';
import { Dot } from '../deploy/dot';
import { shortCommit } from '../deploy/wording';
import { Dialog } from '../ui/dialog';
import { Icon } from '../ui/icon';
import { type CiRun, describeJob, isActive, progressOf, stateDots, stateTexts } from './ci';
import { CiWatch } from './ci-watch';

const fallbackTexts = {
  passed: 'CI en verde',
  failed: 'La CI ha fallado',
  running: 'CI en curso',
  none: 'CI en curso',
} as const;

@Component({
  selector: 'nx-ci-status',
  imports: [Dialog, Dot, Icon],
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
          <ul class="ci-jobs" aria-label="Trabajos">
            @for (job of run.jobs; track $index) {
              <li>
                <nx-dot [status]="job.dot" />
                <span class="lines">{{ job.name }}</span>
                <span class="muted">{{ job.time }}</span>
              </li>
            }
          </ul>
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
            <button
              class="button"
              type="button"
              [disabled]="watch.isRetrying(run.id)"
              (click)="watch.retry(run)"
            >
              <nx-icon [name]="watch.isRetrying(run.id) ? 'spinner' : 'reload'" [size]="18" />
              Repetir CI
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
    const { total, jobs } = this.watch.usual();
    const now = this.watch.now();
    return {
      ...run,
      progress: progressOf(run, total, now),
      jobs: run.jobs.map((job) => describeJob(job, run, jobs[job.name], now)),
    };
  });

  protected cut(run: CiRun) {
    this.cutting.set(null);
    void this.watch.cut(run);
  }
}
