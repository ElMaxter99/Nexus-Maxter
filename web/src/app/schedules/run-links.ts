import { Component, input } from '@angular/core';
import { type Params, RouterLink } from '@angular/router';
import { Icon } from '../ui/icon';

export type RunLink = { label: string; value: string; path: string[] | null; query?: Params };

/** Where a run comes from and what it launched. */
@Component({
  selector: 'nx-run-links',
  imports: [Icon, RouterLink],
  template: `
    <ul class="list run-links">
      @for (link of links(); track link.label) {
        <li>
          @if (link.path; as path) {
            <a class="row" [routerLink]="path" [queryParams]="link.query">
              <span class="lines">
                <span class="label-sub">{{ link.label }}</span>
                <span class="label-main">{{ link.value }}</span>
              </span>
              <nx-icon class="chevron" name="chevron" [size]="18" />
            </a>
          } @else {
            <div class="row">
              <span class="lines">
                <span class="label-sub">{{ link.label }}</span>
                <span class="label-main">{{ link.value }}</span>
              </span>
            </div>
          }
        </li>
      }
    </ul>
  `,
})
export class RunLinks {
  readonly links = input.required<RunLink[]>();
}
