import { Component, computed, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { FirstSteps } from '../connections/first-steps';
import type { Connection } from '../connections/providers';
import { Api } from '../core/api';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { createLoader } from '../ui/loader';
import { type Target, TargetIcon } from '../ui/target-icon';
import { type ComponentType, componentTypes } from './component-types';
import { Draft } from './draft';
import { Round } from './round';

@Component({
  selector: 'nx-choose-target',
  imports: [Badge, Icon, Page, RouterLink, TargetIcon],
  host: { class: 'narrow' },
  template: `
    <nx-page
      heading="Añadir componente"
      [back]="{ path: '/projects/' + draft.projectId, label: draft.project.value()?.name ?? 'Proyecto' }"
      [task]="true"
    >
      <section class="column choices">
        <h2 id="types">Tipo</h2>
        <div class="column choices" role="group" aria-labelledby="types">
          @for (choice of choices(); track choice.target) {
            @switch (choice.state) {
              @case ('checking') {
                <div class="option" aria-busy="true">
                  <span class="skeleton tile large"></span>
                  <span class="lines stack tight">
                    <span class="skeleton text"></span>
                    <span class="skeleton text short"></span>
                  </span>
                </div>
              }
              @case ('locked') {
                <div class="option locked">
                  <span class="tile large"><nx-icon name="lock" [size]="21" /></span>
                  <span class="lines">
                    <span class="label-main">{{ choice.label }}</span>
                    <span class="label-sub">{{ choice.detail }} sin conectar</span>
                  </span>
                  <a
                    class="button"
                    [routerLink]="'/connections/' + choice.provider"
                    [attr.aria-label]="'Conectar ' + choice.detail"
                    (click)="leaveToConnect(choice.target)"
                  >
                    Conectar
                  </a>
                </div>
              }
              @case ('added') {
                <div class="option">
                  <nx-target-icon [target]="choice.target" />
                  <span class="lines">
                    <span class="label-main">{{ choice.label }}</span>
                    <span class="label-sub">{{ choice.detail }}</span>
                  </span>
                  <nx-badge kind="ok">Añadido</nx-badge>
                </div>
              }
              @default {
                <label class="option selectable">
                  <nx-target-icon [target]="choice.target" />
                  <span class="lines">
                    <span class="label-main">{{ choice.label }}</span>
                    <span class="label-sub">{{ choice.detail }}</span>
                  </span>
                  <input
                    class="checkbox"
                    type="checkbox"
                    [checked]="isChosen(choice.target)"
                    (change)="toggle(choice.target)"
                  />
                </label>
              }
            }
          }
        </div>
      </section>
      <button
        foot
        class="button primary"
        type="button"
        [disabled]="ready().length === 0"
        (click)="start()"
      >
        {{ ready().length > 1 ? 'Continuar con ' + ready().length : 'Continuar' }}
      </button>
    </nx-page>
  `,
})
export class ChooseTarget {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly round = inject(Round);
  private readonly steps = inject(FirstSteps);
  protected readonly draft = inject(Draft);

  private readonly connections = createLoader(() => this.api.get<Connection[]>('/connections'));

  protected readonly choices = computed(() =>
    componentTypes.map((type) => ({ ...type, state: this.stateOf(type) })),
  );
  protected readonly ready = computed(() =>
    this.choices()
      .filter(({ target, state }) => state === 'free' && this.isChosen(target))
      .map(({ target }) => target),
  );

  constructor() {
    this.draft.forgetReview();
  }

  protected isChosen(target: Target) {
    return this.draft.types().some((type) => type.target === target);
  }

  protected toggle(target: Target) {
    const chosen = this.draft.types().map((type) => type.target);
    const types = this.isChosen(target)
      ? chosen.filter((other) => other !== target)
      : [...chosen, target];
    return this.router.navigate([this.draft.path], {
      queryParams: this.draft.listQuery(types),
      replaceUrl: true,
    });
  }

  protected leaveToConnect(target: Target) {
    const types = [...this.draft.types().map((type) => type.target), target];
    const queryParams = this.draft.listQuery(types);
    this.steps.leaveComponent(
      undefined,
      this.router.serializeUrl(this.router.createUrlTree([this.draft.path], { queryParams })),
    );
  }

  protected start() {
    this.round.forgetFailures();
    const ready = this.ready();
    const [first] = ready;
    if (!first) return;
    const types = this.choices()
      .filter(({ target, state }) => state === 'added' || ready.includes(target))
      .map(({ target }) => target);
    return this.router.navigate([this.draft.path], {
      queryParams: this.draft.queryFor(first, 1, types),
    });
  }

  /** When the accounts cannot be read nothing is locked: each step asks for its own. */
  private stateOf({ target, provider }: ComponentType) {
    if (this.round.isAdded(target)) return 'added';
    if (!provider || this.connections.failure()) return 'free';
    const connections = this.connections.value();
    if (!connections) return 'checking';
    const account = connections.find((connection) => connection.provider === provider)?.account;
    return account ? 'free' : 'locked';
  }
}
