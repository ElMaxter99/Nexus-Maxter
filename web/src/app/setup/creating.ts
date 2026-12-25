import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiProblem } from '../core/api';
import { Icon } from '../ui/icon';
import { Note } from '../ui/note';
import { CheckList } from './check-list';
import { GitHubAccess } from './github-access';
import { lacksPermission, providerText } from './provider-text';
import type { PullRequestTask } from './pull-request-task';

export function creatingProblem(failure: unknown) {
  if (lacksPermission(failure)) return 'Falta permiso para escribir en el repositorio';
  if (failure instanceof ApiProblem && failure.code === 'nameTaken') {
    return 'Ya hay un componente con ese nombre';
  }
  return providerText(failure);
}

@Component({
  selector: 'nx-creating',
  imports: [CheckList, GitHubAccess, Note],
  template: `
    @if (failure(); as failure) {
      <nx-note kind="bad">
        {{ failure }}
        @if (name() && lacksPermission(task().failure())) {
          <nx-github-access action>Dar permiso</nx-github-access>
        }
      </nx-note>
    }
    @if (name(); as name) {
      <div class="card creating">
        <div class="creating-head">
          <h2>{{ name }}</h2>
          <span class="muted">{{ done() }} de {{ task().checks().length }}</span>
        </div>
        <div
          class="progress"
          role="progressbar"
          aria-label="Progreso"
          aria-valuemin="0"
          [attr.aria-valuemax]="task().checks().length"
          [attr.aria-valuenow]="done()"
        >
          <span [style.width.%]="(done() / task().checks().length) * 100"></span>
        </div>
        <nx-check-list aria-live="polite" [checks]="task().checks()" />
      </div>
    } @else {
      <nx-check-list aria-live="polite" [checks]="task().checks()" />
    }
  `,
})
export class Creating {
  readonly task = input.required<PullRequestTask>();
  readonly name = input<string>();
  protected readonly lacksPermission = lacksPermission;
  protected readonly done = computed(
    () =>
      this.task()
        .checks()
        .filter(({ state }) => state === 'ok').length,
  );
  protected readonly failure = computed(() => {
    const failure = this.task().failure();
    return failure ? creatingProblem(failure) : undefined;
  });
}

@Component({
  selector: 'nx-pull-request-opened',
  imports: [Icon, RouterLink],
  template: `
    @if (task().pullRequest(); as pullRequest) {
      <div class="empty" role="status">
        <span class="emblem ok"><nx-icon name="check" [size]="32" [weight]="2" /></span>
        <div>
          <h2>PR abierta</h2>
          <p class="muted">
            #{{ pullRequest.number }} · {{ pullRequest.files }}
            {{ pullRequest.files === 1 ? 'archivo' : 'archivos' }}
          </p>
        </div>
        <div class="stack tight outcome">
          <a class="button primary" [href]="pullRequest.url" target="_blank" rel="noopener">
            <nx-icon name="external" [size]="18" />
            Ver PR en GitHub
          </a>
          <a class="button" [routerLink]="'/projects/' + projectId()">Ir al proyecto</a>
        </div>
      </div>
    }
  `,
})
export class PullRequestOpened {
  readonly task = input.required<PullRequestTask>();
  readonly projectId = input.required<string>();
}
