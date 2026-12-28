import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Dot } from '../deploy/dot';
import { Icon } from '../ui/icon';
import { describeSituation } from './activity';
import { ActivityWatch } from './activity-watch';

const names = { free: 'Libre', busy: 'Ocupado', blocked: 'Bloqueado' } as const;

/** Whether Nexus is free, and otherwise why not and for how long. */
@Component({
  selector: 'nx-activity-bar',
  imports: [Dot, Icon, NgTemplateOutlet, RouterLink],
  template: `
    <section class="card activity" aria-label="Estado de Nexus">
      @if (watch.failed()) {
        <div class="activity-row">
          <nx-dot status="unknown" />
          <span class="lines" role="status"><strong>Sin datos de la CI</strong></span>
          <button class="button" type="button" (click)="watch.refresh()">Reintentar</button>
        </div>
      } @else if (situation(); as now) {
        @if (now.link; as link) {
          <a class="activity-row" [class]="now.state" [class.late]="now.late" [routerLink]="link">
            <ng-container [ngTemplateOutlet]="content" />
            <nx-icon class="chevron" name="chevron" [size]="18" />
          </a>
        } @else {
          <div class="activity-row" [class]="now.state">
            <ng-container [ngTemplateOutlet]="content" />
          </div>
        }
        <ng-template #content>
          <nx-dot [status]="now.dot" />
          <span class="activity-text">
            <span role="status">
              <strong [class.danger-text]="now.dot === 'failed'">{{ names[now.state] }}</strong>
              @if (now.reason) {
                · {{ now.reason }}
              }
            </span>
            <span class="activity-detail">{{ now.detail }}</span>
          </span>
        </ng-template>
        @if (now.percent !== null) {
          <div
            class="activity-progress"
            role="progressbar"
            aria-valuemin="0"
            aria-valuemax="100"
            [class.late]="now.late"
            [attr.aria-label]="now.reason"
            [attr.aria-valuenow]="now.percent"
          >
            <span [style.width.%]="now.percent"></span>
          </div>
        }
      } @else {
        <div class="activity-row" role="status" aria-label="Cargando el estado">
          <span class="skeleton round"></span>
          <span class="activity-text">
            <span class="skeleton text"></span>
            <span class="skeleton text"></span>
          </span>
        </div>
      }
    </section>
  `,
})
export class ActivityBar {
  /** Undefined until it is known. */
  readonly hasChanges = input.required<boolean | undefined>();
  readonly latest = input.required<string>();
  protected readonly watch = inject(ActivityWatch);
  protected readonly names = names;
  protected readonly situation = computed(() => {
    const activity = this.watch.activity();
    const hasChanges = this.hasChanges();
    return (
      activity &&
      hasChanges !== undefined &&
      describeSituation(activity, {
        hasChanges,
        latest: this.latest(),
        usualCi: this.watch.usualCi(),
        now: this.watch.now(),
      })
    );
  });
}
