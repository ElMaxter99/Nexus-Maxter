import { Component, inject, input } from '@angular/core';
import { Api } from '../core/api';
import { Icon } from '../ui/icon';
import { createLoader } from '../ui/loader';

@Component({
  selector: 'nx-github-access',
  imports: [Icon],
  template: `
    @if (connection.value(); as connection) {
      <a
        class="button"
        [class.primary]="primary()"
        [href]="connection.manageUrl"
        target="_blank"
        rel="noopener"
      >
        <nx-icon name="external" [size]="18" />
        <ng-content />
      </a>
    }
  `,
})
export class GitHubAccess {
  private readonly api = inject(Api);
  readonly primary = input(false);
  protected readonly connection = createLoader(() =>
    this.api.get<{ manageUrl: string }>('/connections/github'),
  );
}
