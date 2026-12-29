import { Component, computed, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Toasts } from '../core/toasts';
import type { EnvironmentName } from '../projects/project-details';
import { Page } from '../shell/page';
import { LoadError } from '../ui/load-error';
import { RecoveryCreation } from '../vault/recovery-creation';
import {
  configurationLabel,
  configurationProblem,
  createConfigurationLoader,
} from './configuration-data';
import { ImportReview } from './import-review';
import { type ImportSource, ImportSourcePicker } from './import-source';

@Component({
  imports: [ImportReview, ImportSourcePicker, LoadError, Page, RecoveryCreation],
  template: `
    @if (configuration(); as current) {
      @if (step() === 'review' && source(); as chosen) {
        @if (creating()) {
          <nx-recovery-creation [back]="back()" (created)="settle()" />
        }
        <nx-import-review
          [hidden]="creating()"
          (codeAsked)="creating.set(true)"
          [componentId]="id()"
          [environment]="environment()"
          [configuration]="current"
          [source]="chosen"
          [back]="{ path: pickPath(), label: label(), query: { environment: environment() } }"
        />
      } @else {
        <nx-import-source
          [back]="back()"
          [environments]="data.value()?.environments ?? []"
          [environment]="environment()"
          (environmentChange)="choose($event)"
          (read)="review($event)"
        />
      }
    } @else {
      <nx-page heading="Importar .env" [back]="back()">
        @if (failure(); as problem) {
          <nx-load-error [text]="problemText(problem)" (retry)="data.load()" />
        } @else {
          <div class="column review" aria-busy="true">
            <span class="skeleton segments-placeholder"></span>
            <span class="skeleton half-block"></span>
          </div>
        }
      </nx-page>
    }
  `,
})
export class ImportPage {
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);
  readonly id = input.required<string>();
  readonly chosen = input<string>(undefined, { alias: 'environment' });
  readonly step = input<string>();
  protected readonly data = createConfigurationLoader(this.id);
  protected readonly problemText = configurationProblem;
  /** The review stays behind, so that nothing chosen in it is lost. */
  protected readonly creating = signal(false);
  protected readonly source = signal<ImportSource | undefined>(undefined);

  protected readonly environment = computed((): EnvironmentName => {
    const environments = this.data.value()?.environments ?? [];
    return environments.find((name) => name === this.chosen()) ?? environments[0] ?? 'pre';
  });
  private readonly outcome = computed(() => this.data.value()?.outcomes[this.environment()]);
  protected readonly configuration = computed(() => {
    const outcome = this.outcome();
    return outcome && 'value' in outcome ? outcome.value : undefined;
  });
  protected readonly failure = computed(() => {
    const outcome = this.outcome();
    return outcome && 'failure' in outcome ? outcome.failure : this.data.failure();
  });
  protected readonly pickPath = computed(() => `/components/${this.id()}/configuration/import`);
  protected readonly label = computed(() => configurationLabel(this.data.value()?.component));
  protected readonly back = computed(() => ({
    path: `/components/${this.id()}/configuration`,
    label: this.label(),
    query: { environment: this.environment() },
  }));

  protected async settle() {
    await this.data.load();
    this.creating.set(false);
    this.toasts.show('Código guardado', 'ok');
  }

  protected choose(environment: EnvironmentName) {
    void this.navigate({ environment }, true);
  }

  protected review(source: ImportSource) {
    this.source.set(source);
    void this.navigate({ environment: this.environment(), step: 'review' }, false);
  }

  private navigate(queryParams: Record<string, string>, replaceUrl: boolean) {
    return this.router.navigate([this.pickPath()], { queryParams, replaceUrl });
  }
}
