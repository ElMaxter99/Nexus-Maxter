import { Component, computed, inject, input } from '@angular/core';
import { Api } from '../core/api';
import type { FullComponent } from '../projects/project-details';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { TargetIcon } from '../ui/target-icon';
import type { Publication } from './publication';
import { Publisher } from './publisher';

@Component({
  imports: [Badge, LoadError, Page, Publisher, TargetIcon],
  template: `
    <nx-page heading="Publicador" [back]="back()">
      @if (details.value(); as current) {
        <div class="column compact">
          <div class="component-row">
            <nx-target-icon target="npm" />
            <strong>{{ current.library.name }}</strong>
          </div>
          <p class="from-to mono">
            <strong>{{ current.version }}</strong>
            <nx-badge kind="ok">En npm</nx-badge>
          </p>
          <nx-publisher [publication]="current.publication" [primary]="true" />
        </div>
      } @else if (details.failure()) {
        <nx-load-error (retry)="details.load()" />
      } @else {
        <div class="column compact" aria-busy="true">
          <span class="skeleton identity"></span>
          <span class="skeleton heading"></span>
          <span class="skeleton half-block"></span>
        </div>
      }
    </nx-page>
  `,
})
export class PublisherPage {
  private readonly api = inject(Api);
  readonly libraryId = input.required<string>();
  protected readonly details = createLoader(async () => {
    const path = `/components/${this.libraryId()}`;
    const [library, plan] = await Promise.all([
      this.api.get<FullComponent>(path),
      this.api.post<{ candidate: { version: string }; publication: Publication }>(
        `${path}/deployments/plan`,
        { environment: 'pro' },
      ),
    ]);
    const version = library.environments[0]?.deployed?.version ?? plan.candidate.version;
    return { library, version, publication: plan.publication };
  });
  protected readonly back = computed(() => ({
    path: `/libraries/${this.libraryId()}`,
    label: this.details.value()?.library.name ?? 'Librería',
  }));
}
