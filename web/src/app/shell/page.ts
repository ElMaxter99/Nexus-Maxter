import { Component, effect, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '../ui/icon';
import { Chrome } from './chrome';

export type BackLink = { path: string; label: string; query?: Record<string, string> };

@Component({
  selector: 'nx-page',
  imports: [Icon, RouterLink],
  template: `
    <div class="page" [class.form]="form()">
      <header class="page-header" [class.with-back]="back()">
        @if (back(); as link) {
          <a class="icon-button back" [routerLink]="link.path" [queryParams]="link.query ?? null" aria-label="Volver">
            <nx-icon name="back" [size]="22" />
          </a>
        }
        <div class="page-title">
          @if (back(); as link) {
            <a class="crumb" [routerLink]="link.path" [queryParams]="link.query ?? null">{{ link.label }}</a>
          }
          <h1 tabindex="-1">{{ heading() }}</h1>
        </div>
        <ng-content select="[action]" />
      </header>
      <div class="page-body"><ng-content /></div>
      <div class="foot"><ng-content select="[foot]" /></div>
    </div>
  `,
})
export class Page {
  readonly heading = input.required<string>();
  readonly back = input<BackLink>();
  readonly form = input(false);
  readonly task = input(false);

  constructor() {
    const chrome = inject(Chrome);
    effect((onCleanup) => {
      chrome.focusedTask.set(this.task());
      onCleanup(() => chrome.focusedTask.set(false));
    });
  }
}
