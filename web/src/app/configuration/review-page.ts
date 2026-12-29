import { Component, computed, DestroyRef, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Attempt } from '../access/attempt';
import { Api, ApiProblem } from '../core/api';
import { Passkeys } from '../core/passkeys';
import { problemText } from '../core/text';
import { Toasts } from '../core/toasts';
import type { EnvironmentName, FullComponent } from '../projects/project-details';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { EnvironmentTag } from '../ui/environment-tag';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { NeedsConnection } from '../ui/needs-connection';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';
import {
  type Configuration,
  changeLabels,
  configurationPath,
  isSecret,
  nextVersion,
} from './configuration';
import { configurationLabel, configurationProblem } from './configuration-data';
import { writeManifest } from './sealing';

@Component({
  imports: [Badge, EnvironmentTag, Icon, LoadError, NeedsConnection, Note, Page, SubmitButton],
  template: `
    <nx-page heading="Revisar cambios" [back]="back()">
      @if (review.value()?.configuration; as configuration) {
        <div class="column review">
          @if (outdated()) {
            <nx-note kind="bad">
              Hay una versión más nueva
              <button action class="button" type="button" (click)="refresh()">
                <nx-icon name="reload" [size]="18" />
                Actualizar
              </button>
            </nx-note>
          } @else if (configuration.unsigned) {
            <nx-note kind="bad">Hay cambios sin firmar en GitHub</nx-note>
          } @else if (failure(); as problem) {
            <nx-note [kind]="problem.kind">
              {{ problem.text }}
              <button action class="button" type="button" (click)="publish()">
                <nx-icon name="reload" [size]="18" />
                Reintentar
              </button>
            </nx-note>
          }
          <p class="place version-step">
            <nx-environment-tag [name]="environment()" />
            @if (configuration.published; as published) {
              <span class="mono muted">{{ published.version }}</span>
              <nx-icon name="chevron" [size]="16" />
            }
            <strong class="mono">{{ next() }}</strong>
          </p>
          @if (changed().length) {
            <ul class="list" aria-label="Cambios">
              @for (variable of changed(); track variable.name) {
                <li class="change">
                  <span class="identity-row">
                    <strong class="lines mono variable-name">{{ variable.name }}</strong>
                    @if (isSecret(variable)) {
                      <nx-icon name="lock" [size]="16" />
                      <span class="visually-hidden">Secreto</span>
                    }
                    <nx-badge class="plain-badge" kind="new">{{ labels[variable.change!] }}</nx-badge>
                  </span>
                  @if (variable.previous !== null && variable.previous !== undefined) {
                    <del class="mono">− {{ variable.previous }}</del>
                  }
                  @if (variable.kind === 'value') {
                    <ins class="mono">+ {{ variable.value }}</ins>
                  }
                </li>
              }
            </ul>
            <div class="actions review-actions">
              <button nxNeedsConnection nxSubmit class="wide-only" type="button" busyLabel="Publicando" [busy]="attempt.busy()" [disabled]="blocked()" (click)="publish()">
                <nx-icon name="passkey" [size]="18" />
                Publicar
              </button>
              <button nxNeedsConnection class="button ghost danger-text" type="button" [disabled]="attempt.busy() || discarding()" (click)="discard()">
                <nx-icon [name]="discarding() ? 'spinner' : 'retry'" [size]="18" />
                Descartar
              </button>
            </div>
          } @else {
            <div class="empty small">
              <span class="emblem accent"><nx-icon name="check" [size]="32" /></span>
              <h2>Sin cambios</h2>
            </div>
          }
        </div>
      } @else if (review.failure()) {
        <nx-load-error [text]="loadProblem(review.failure())" (retry)="review.load()" />
      } @else {
        <div class="column review" aria-busy="true">
          <span class="skeleton text short"></span>
          <span class="skeleton half-block"></span>
        </div>
      }
      @if (changed().length) {
        <ng-container foot>
          <button nxNeedsConnection nxSubmit class="phone-only" type="button" busyLabel="Publicando" [busy]="attempt.busy()" [disabled]="blocked()" (click)="publish()">
            <nx-icon name="passkey" [size]="18" />
            Publicar
          </button>
        </ng-container>
      }
    </nx-page>
  `,
})
export class ReviewPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly passkeys = inject(Passkeys);
  private readonly toasts = inject(Toasts);
  protected readonly attempt = new Attempt();
  readonly id = input.required<string>();
  readonly environment = input.required<EnvironmentName>();

  protected readonly labels = changeLabels;
  protected readonly isSecret = isSecret;
  protected readonly loadProblem = configurationProblem;
  protected readonly discarding = signal(false);
  protected readonly outdated = signal(false);
  private readonly problem = signal<unknown>(undefined);

  protected readonly review = createLoader(async () => {
    const [component, configuration, secrets] = await Promise.all([
      this.api.get<FullComponent>(`/components/${this.id()}`),
      this.api.get<Configuration>(this.path()),
      this.api.get<Record<string, string>>(`${this.path()}/secrets`),
    ]);
    return { component, configuration, secrets };
  });
  protected readonly changed = computed(
    () => this.review.value()?.configuration.variables.filter(({ change }) => change) ?? [],
  );
  protected readonly next = computed(() => {
    const configuration = this.review.value()?.configuration;
    return configuration && nextVersion(configuration);
  });
  protected readonly blocked = computed(
    () =>
      this.outdated() ||
      this.discarding() ||
      this.attempt.locked() ||
      !!this.review.value()?.configuration.unsigned,
  );
  protected readonly failure = computed(() => {
    const problem = this.problem();
    if (!problem || this.attempt.busy()) return undefined;
    if (this.attempt.locked()) return this.attempt.notice();
    const isKnown =
      problem instanceof ApiProblem &&
      ['offline', 'passkeyDismissed', 'passkeyRejected', 'passkeyMissing'].includes(problem.code);
    return {
      kind: this.attempt.notice()?.kind ?? ('bad' as const),
      text: isKnown ? problemText(problem) : 'No se ha publicado',
    };
  });
  protected readonly back = computed(() => ({
    path: `/components/${this.id()}/configuration`,
    label: configurationLabel(this.review.value()?.component),
    query: { environment: this.environment() },
  }));

  constructor() {
    inject(DestroyRef).onDestroy(() => this.passkeys.stopWaiting());
  }

  protected async refresh() {
    this.outdated.set(false);
    this.problem.set(undefined);
    this.attempt.clear();
    await this.review.load();
  }

  protected async publish() {
    const current = this.review.value();
    if (!current || this.blocked()) return;
    this.problem.set(undefined);
    let version = 0;
    const published = await this.attempt.run(async () => {
      try {
        const manifest = await writeManifest(current.configuration, current.secrets);
        const answer = await this.passkeys.sign(manifest);
        const base = current.configuration.published?.fingerprint ?? null;
        const path = `${this.path()}/publication`;
        ({ version } = await this.api.post<{ version: number }>(path, { base, manifest, answer }));
      } catch (error) {
        if (error instanceof ApiProblem && error.code === 'repositoryChanged') {
          this.outdated.set(true);
        } else this.problem.set(error);
        throw error;
      }
    });
    if (!published) return;
    const environment = this.environment();
    this.toasts.show(`Versión ${version} publicada`, 'ok', {
      label: `Desplegar en ${environment.toUpperCase()}`,
      run: () =>
        void this.router.navigate(['/components', this.id(), 'deploy'], {
          queryParams: { environment },
        }),
    });
    await this.leave();
  }

  protected async discard() {
    this.discarding.set(true);
    try {
      await this.api.post(`${this.path()}/discard`, {});
      await this.leave();
    } catch (error) {
      this.toasts.show(problemText(error), 'bad');
    } finally {
      this.discarding.set(false);
    }
  }

  private leave() {
    return this.router.navigate(['/components', this.id(), 'configuration'], {
      queryParams: { environment: this.environment() },
      replaceUrl: true,
    });
  }

  private path() {
    return configurationPath(this.id(), this.environment());
  }
}
