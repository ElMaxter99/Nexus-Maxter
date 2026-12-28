import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, input } from '@angular/core';
import { Dot } from '../deploy/dot';
import { Icon } from '../ui/icon';
import { type CurrentCi, describeParts } from './ci';
import { CiWatch } from './ci-watch';

@Component({
  selector: 'nx-ci-jobs',
  imports: [Dot, Icon, NgTemplateOutlet],
  template: `
    <ul class="ci-jobs" [attr.aria-label]="hasWorkflows() ? 'Workflows' : 'Trabajos'">
      @for (part of parts(); track part.key) {
        <li [class.actionable]="part.isRetryable || part.url || part.jobs.length">
          @if (part.steps.length || part.jobs.length) {
            <details [open]="part.isOpen">
              <summary>
                <ng-container [ngTemplateOutlet]="heading" [ngTemplateOutletContext]="{ $implicit: part }" />
                <nx-icon class="muted ci-toggle" name="chevron" [size]="16" />
              </summary>
              @if (part.jobs.length) {
                <ul class="ci-inside" [attr.aria-label]="'Trabajos de ' + part.name">
                  @for (job of part.jobs; track job.id) {
                    <li>
                      <nx-dot [status]="job.dot" />
                      <span class="lines">
                        {{ job.name }}
                        <span class="ci-took" [class.failed]="job.dot === 'failed'">{{ job.time }}</span>
                      </span>
                      @if (job.isRetryable) {
                        <ng-container [ngTemplateOutlet]="retry" [ngTemplateOutletContext]="{ $implicit: job }" />
                      }
                    </li>
                  }
                </ul>
              } @else {
                <ul class="ci-inside ci-steps" [attr.aria-label]="'Pasos de ' + part.name">
                  @for (step of part.steps; track $index) {
                    <li>
                      <nx-dot [status]="step.dot" />
                      <span class="lines mono">{{ step.name }}</span>
                      <span class="ci-took" [class.failed]="step.dot === 'failed'" [class.slow]="step.usual">
                        {{ step.time }}
                        @if (step.usual) {
                          <span>{{ step.usual }}</span>
                        }
                      </span>
                    </li>
                  }
                </ul>
              }
            </details>
          } @else {
            <div class="ci-job">
              <ng-container [ngTemplateOutlet]="heading" [ngTemplateOutletContext]="{ $implicit: part }" />
            </div>
          }
          @if (part.isRetryable) {
            <ng-container [ngTemplateOutlet]="retry" [ngTemplateOutletContext]="{ $implicit: part }" />
          } @else if (part.url) {
            <a
              class="button ghost ci-action"
              [href]="part.url"
              target="_blank"
              rel="noopener"
              [attr.aria-label]="'Ver ' + part.name"
            >
              <nx-icon name="external" [size]="16" />
              Ver
            </a>
          }
        </li>
      }
    </ul>
    <ng-template #heading let-part>
      <nx-dot [status]="part.dot" />
      <span class="lines">{{ part.name }}</span>
      <span class="ci-took" [class.failed]="part.dot === 'failed'">{{ part.time }}</span>
    </ng-template>
    <ng-template #retry let-job>
      <button
        class="button ci-action"
        type="button"
        [attr.aria-label]="'Repetir ' + job.name"
        [disabled]="!!repeating()"
        (click)="watch.retry(run(), job)"
      >
        <nx-icon [name]="repeating() === job.id ? 'spinner' : 'reload'" [size]="16" />
        Repetir
      </button>
    </ng-template>
  `,
})
export class CiJobs {
  readonly run = input.required<CurrentCi>();
  protected readonly watch = inject(CiWatch);
  protected readonly repeating = computed(() => this.watch.repeating(this.run().id));
  protected readonly parts = computed(() =>
    describeParts(this.run(), this.watch.usual(), this.watch.now()),
  );
  protected readonly hasWorkflows = computed(() =>
    this.run().jobs.some(({ jobs }) => !!jobs?.length),
  );
}
