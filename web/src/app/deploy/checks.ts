import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '../ui/icon';
import type { Check } from './deployment';
import { Dot } from './dot';
import { checkText } from './wording';

@Component({
  selector: 'nx-checks',
  imports: [Dot, Icon, RouterLink],
  template: `
    <ul class="checks" [class.list]="framed()">
      @for (check of checks(); track check.name) {
        <li>
          <nx-dot [status]="check.status" />
          <span class="lines" [class.muted]="check.status === 'none' || check.status === 'unknown'">
            {{ text(check.name, check.status) }}
          </span>
          @if (check.name === 'ci' && ciUrl() && (check.status === 'running' || check.status === 'failed')) {
            <a class="button ghost" [href]="ciUrl()" target="_blank" rel="noopener">
              <nx-icon name="external" [size]="18" />
              Ver
            </a>
          }
          @if (check.name === 'workedInPre' && check.status === 'failed' && preLink()) {
            <a class="button ghost" [routerLink]="preLink()" [queryParams]="{ environment: 'pre' }">
              Desplegar
            </a>
          }
        </li>
      }
      <ng-content />
    </ul>
  `,
})
export class Checks {
  readonly checks = input.required<Check[]>();
  readonly framed = input(false);
  readonly ciUrl = input<string>();
  readonly preLink = input<string>();
  protected readonly text = checkText;
}
