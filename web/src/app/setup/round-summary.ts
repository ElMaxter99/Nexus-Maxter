import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { TargetIcon } from '../ui/target-icon';
import { Draft } from './draft';
import { Round } from './round';

@Component({
  selector: 'nx-round-summary',
  imports: [Badge, Icon, Page, RouterLink, TargetIcon],
  host: { class: 'narrow' },
  template: `
    <nx-page heading="Añadir componente" [task]="true">
      <div class="round-result" role="status">
        <span class="emblem" [class]="complete() ? 'ok' : 'bad'">
          <nx-icon [name]="complete() ? 'check' : 'warning'" [size]="32" [weight]="2" />
        </span>
        <h2>{{ title() }}</h2>
      </div>
      <ul class="list">
        @for (item of items(); track item.target) {
          <li class="row">
            <nx-target-icon [target]="item.target" />
            @if (item.outcome; as outcome) {
              <span class="lines">
                <span class="label-main">{{ outcome.name }}</span>
                <span class="label-sub">
                  {{ outcome.state === 'failed' ? outcome.problem : item.label }}
                </span>
              </span>
              @if (outcome.state === 'failed') {
                <a
                  class="button"
                  [routerLink]="draft.path"
                  [queryParams]="draft.queryFor(item.target)"
                  [attr.aria-label]="'Reintentar ' + outcome.name"
                >
                  Reintentar
                </a>
              } @else if (outcome.pullRequest) {
                <a
                  class="button"
                  [href]="outcome.pullRequest"
                  target="_blank"
                  rel="noopener"
                  [attr.aria-label]="'Ver PR de ' + outcome.name"
                >
                  <nx-icon name="external" [size]="18" />
                  Ver PR
                </a>
              } @else {
                <nx-badge kind="ok">Añadido</nx-badge>
              }
            }
          </li>
        }
      </ul>
      <ng-container foot>
        <a class="button primary" [routerLink]="'/projects/' + draft.projectId">Ir al proyecto</a>
        <a class="button" [routerLink]="draft.path" (click)="draft.startRound()">Añadir más</a>
      </ng-container>
    </nx-page>
  `,
})
export class RoundSummary {
  protected readonly draft = inject(Draft);
  private readonly round = inject(Round);

  protected readonly items = computed(() =>
    this.draft
      .types()
      .map(({ target, label }) => ({ target, label, outcome: this.round.outcomes()[target] }))
      .filter(({ outcome }) => outcome),
  );
  private readonly added = computed(
    () => this.items().filter(({ outcome }) => outcome?.state === 'added').length,
  );
  protected readonly complete = computed(() => this.added() === this.items().length);
  protected readonly title = computed(() => {
    if (!this.complete()) return `${this.added()} de ${this.items().length} añadidos`;
    return this.added() === 1 ? 'Componente añadido' : `${this.added()} componentes añadidos`;
  });
}
