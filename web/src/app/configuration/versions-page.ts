import { Component, computed, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Api, ApiProblem } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { displayName, plural, problemText, relativeTime } from '../core/text';
import { Toasts } from '../core/toasts';
import type { EnvironmentName, FullComponent } from '../projects/project-details';
import { Page } from '../shell/page';
import { EnvironmentTag } from '../ui/environment-tag';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { NeedsConnection } from '../ui/needs-connection';
import { type Configuration, type ConfigurationVersion, configurationPath } from './configuration';
import { configurationLabel, configurationProblem, readVersions } from './configuration-data';

const NAMED = 2;

@Component({
  imports: [EnvironmentTag, Icon, LoadError, NeedsConnection, Page],
  template: `
    <nx-page heading="Versiones" [back]="back()">
      @if (history.value()?.component; as component) {
        <p class="place">
          <nx-environment-tag [name]="environment()" />
          <span class="muted">{{ component.name }} · {{ component.project.name }}</span>
        </p>
        @if (rows().length) {
          <ul class="list" aria-label="Versiones">
            @for (row of rows(); track row.commit) {
              <li class="configuration-version">
                <strong class="mono">Versión {{ row.version }}</strong>
                <span class="what">{{ row.what }}</span>
                <span class="muted who">{{ row.who }}</span>
                @if (!$first) {
                  <button
                    nxNeedsConnection
                    class="button"
                    type="button"
                    [disabled]="restoring() !== undefined"
                    [attr.aria-label]="'Recuperar la versión ' + row.version"
                    (click)="restore(row)"
                  >
                    <nx-icon [name]="restoring() === row.commit ? 'spinner' : 'retry'" [size]="18" />
                    Recuperar
                  </button>
                }
              </li>
            }
          </ul>
        } @else {
          <div class="empty">
            <span class="emblem accent"><nx-icon name="clock" [size]="32" /></span>
            <h2>Sin versiones</h2>
          </div>
        }
      } @else if (history.failure()) {
        <nx-load-error [text]="loadProblem(history.failure())" (retry)="history.load()" />
      } @else {
        <div class="column" aria-busy="true">
          <span class="skeleton text short"></span>
          <span class="skeleton half-block"></span>
        </div>
      }
    </nx-page>
  `,
})
export class VersionsPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly confirmation = inject(Confirmation);
  private readonly toasts = inject(Toasts);
  readonly id = input.required<string>();
  readonly environment = input.required<EnvironmentName>();
  protected readonly loadProblem = configurationProblem;
  protected readonly restoring = signal<string | undefined>(undefined);

  protected readonly history = createLoader(async () => {
    const [component, versions] = await Promise.all([
      this.api.get<FullComponent>(`/components/${this.id()}`),
      readVersions(this.api, this.id(), this.environment()),
    ]);
    return { component, versions };
  });
  protected readonly rows = computed(() =>
    (this.history.value()?.versions ?? []).map((version) => ({
      ...version,
      what:
        version.changed.length > NAMED
          ? plural(version.changed.length, 'variable', 'variables')
          : version.changed.join(', '),
      who: `${displayName(version.author)} · ${displayName(relativeTime(version.createdAt))}`,
    })),
  );
  protected readonly back = computed(() => ({
    path: `/components/${this.id()}/configuration`,
    label: configurationLabel(this.history.value()?.component),
    query: { environment: this.environment() },
  }));

  /** It would replace what is waiting to be published. */
  protected async restore({ commit }: ConfigurationVersion) {
    const path = configurationPath(this.id(), this.environment());
    this.restoring.set(commit);
    try {
      const { variables } = await this.api.get<Configuration>(path);
      if (variables.some(({ change }) => change)) {
        this.toasts.show('Publica o descarta antes los cambios', 'bad');
      } else {
        const outcome = await this.confirmation.guard(() =>
          this.api.post(`${path}/versions/${commit}/restore`),
        );
        if (outcome === cancelled) return;
      }
      await this.router.navigate([
        '/components',
        this.id(),
        'configuration',
        this.environment(),
        'review',
      ]);
    } catch (error) {
      const isLocked = error instanceof ApiProblem && error.code === 'notSupported';
      this.toasts.show(isLocked ? 'Las claves han cambiado' : problemText(error, 'GitHub'), 'bad');
    } finally {
      this.restoring.set(undefined);
    }
  }
}
