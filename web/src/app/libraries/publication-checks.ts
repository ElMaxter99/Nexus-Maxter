import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Check, Plan } from '../deploy/deployment';
import { Dot, type DotStatus } from '../deploy/dot';
import { checkText } from '../deploy/wording';

@Component({
  selector: 'nx-publication-checks',
  imports: [Dot, RouterLink],
  template: `
    <ul class="list checks">
      @for (check of rows(); track check.name) {
        <li>
          <nx-dot [status]="check.dot" />
          <span class="lines" [class.muted]="check.dot === 'none' || check.dot === 'unknown'">
            {{ check.text }}
          </span>
          @if (check.name === 'ci' && (check.status === 'failed' || check.status === 'running')) {
            <a class="button ghost" [href]="ciUrl()" target="_blank" rel="noopener">Ver</a>
          }
          @if (check.name === 'workflow' && check.status === 'none') {
            <a class="button ghost" [routerLink]="['/components', libraryId(), 'workflows']">
              Actualizar
            </a>
          }
        </li>
      }
    </ul>
  `,
})
export class PublicationChecks {
  readonly plan = input.required<Plan>();
  readonly libraryId = input.required<string>();
  readonly ciUrl = input.required<string>();
  protected readonly rows = computed(() =>
    this.plan()
      .checks.filter(({ name, status }) => name !== 'version' || status !== 'passed')
      .map((check) => ({ ...check, dot: dotOf(check), text: this.textOf(check) })),
  );

  private textOf({ name, status }: Check) {
    const { candidate, current } = this.plan();
    const isOut = current.version === candidate.version;
    return name === 'unpublished' && status === 'failed' && isOut
      ? `La ${candidate.version} ya está en npm`
      : checkText(name, status);
  }
}

const dotOf = ({ name, status }: Check): DotStatus =>
  ((name === 'workflow' || name === 'publisher') && status !== 'passed') ||
  (name === 'npmKey' && status === 'none')
    ? 'approval'
    : status;
