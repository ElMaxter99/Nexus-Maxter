import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Connection } from '../core/connection';
import { Dot } from '../deploy/dot';
import { Icon } from '../ui/icon';
import type { Target } from '../ui/target-icon';
import { describeStatus } from './status';
import { StatusWatch } from './status-watch';

const MOST_ROWS = 4;

/** Which components are free, and what keeps the others busy or blocked. */
@Component({
  selector: 'nx-status-bar',
  imports: [Dot, Icon, NgTemplateOutlet, RouterLink],
  template: `
    @if (!connection.away()) {
      <section class="card activity" [attr.aria-label]="'Estado de ' + of()">
        @if (rows(); as rows) {
          <ul class="status-rows">
            @for (row of rows.first; track row.key) {
              <ng-container [ngTemplateOutlet]="line" [ngTemplateOutletContext]="{ $implicit: row }" />
            }
          </ul>
          @if (rows.more.length) {
            <details class="status-more">
              <summary>
                <span>{{ rows.more.length }} más</span>
                <nx-icon class="ci-toggle" name="chevron" [size]="18" />
              </summary>
              <ul class="status-rows">
                @for (row of rows.more; track row.key) {
                  <ng-container [ngTemplateOutlet]="line" [ngTemplateOutletContext]="{ $implicit: row }" />
                }
              </ul>
            </details>
          }
          @if (rows.free.length) {
            <ul class="status-rows">
              @for (row of rows.free; track row.key) {
                <ng-container [ngTemplateOutlet]="line" [ngTemplateOutletContext]="{ $implicit: row }" />
              }
            </ul>
          }
        } @else {
          <div class="activity-row status-row" role="status" aria-label="Cargando el estado">
            <span class="skeleton round"></span>
            <span class="activity-text">
              <span class="skeleton text"></span>
              <span class="skeleton text"></span>
            </span>
          </div>
        }
      </section>
    }
    <ng-template #line let-row>
      <li>
        @if (row.link) {
          <a class="activity-row status-row" [class]="row.state" [class.late]="row.late" [routerLink]="row.link">
            <ng-container [ngTemplateOutlet]="content" [ngTemplateOutletContext]="{ $implicit: row }" />
            <nx-icon class="chevron" name="chevron" [size]="18" />
          </a>
        } @else {
          <div class="activity-row status-row" [class]="row.state">
            <ng-container [ngTemplateOutlet]="content" [ngTemplateOutletContext]="{ $implicit: row }" />
            @if (row.state === 'unknown') {
              <button class="button" type="button" (click)="watch.refresh()">Reintentar</button>
            }
          </div>
        }
        @if (row.percent !== null) {
          <div
            class="activity-progress"
            role="progressbar"
            aria-valuemin="0"
            aria-valuemax="100"
            [class.late]="row.late"
            [attr.aria-label]="row.names ? row.names + ': ' + row.reason : row.reason"
            [attr.aria-valuenow]="row.percent"
          >
            <span [style.width.%]="row.percent"></span>
          </div>
        }
      </li>
    </ng-template>
    <ng-template #content let-row>
      <nx-dot [status]="row.dot" />
      <span class="status-text" [class.named]="row.names && row.reason">
        @if (row.short) {
          <span class="activity-detail status-short">{{ row.short }}</span>
        }
        <span aria-live="polite">
          @if (row.names) {
            <strong class="status-names">{{ row.names }}</strong>
            <span class="status-gap">&nbsp;· </span>
          }
          <span class="status-state" [class.danger-text]="row.dot === 'failed'">{{ row.label }}</span>
          @if (row.reason) {
            <span class="status-gap"> · </span>
            <span class="status-reason">{{ row.reason }}</span>
          }
        </span>
        @if (row.detail) {
          <span class="activity-detail status-detail" [class.wide]="row.short">{{ row.detail }}</span>
        }
      </span>
    </ng-template>
  `,
})
export class StatusBar {
  /** As it goes after «Estado de»: «API» or «Tienda». */
  readonly of = input.required<string>();
  readonly components = input.required<{ id: string; name: string; target: Target }[]>();
  readonly ready = input<string | null>();
  protected readonly watch = inject(StatusWatch);
  protected readonly connection = inject(Connection);
  protected readonly rows = computed(() => {
    const { watch } = this;
    const failed = watch.failed();
    const ongoing = failed.has('ongoing') ? null : watch.ongoing();
    const ci = failed.has('ci') ? null : watch.ci();
    if (ongoing === undefined || ci === undefined) return undefined;
    const [usual, now] = [watch.usual(), watch.now()];
    const rows = describeStatus(this.components(), {
      ongoing,
      ci,
      usual,
      now,
      ready: this.ready(),
    });
    const busy = rows.filter(({ state }) => state !== 'free');
    const shown = busy.length > MOST_ROWS ? MOST_ROWS - 1 : busy.length;
    return {
      first: busy.slice(0, shown),
      more: busy.slice(shown),
      free: rows.filter(({ state }) => state === 'free'),
    };
  });
}
