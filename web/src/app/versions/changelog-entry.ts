import { Component, input } from '@angular/core';
import { Dot } from '../deploy/dot';
import { Icon } from '../ui/icon';

export type ChangelogText = { path: string; text: string };

@Component({
  selector: 'nx-changelog-entry',
  imports: [Dot, Icon],
  template: `
    <details class="changelog-entry">
      <summary>
        <nx-dot status="approval" />
        <span class="lines">Añadir {{ version() }} a {{ entry().path }}</span>
        <nx-icon class="changelog-toggle" name="chevron" [size]="16" />
      </summary>
      <pre class="mono" tabindex="0" role="region" aria-label="Entrada del changelog">{{
        entry().text
      }}</pre>
    </details>
  `,
})
export class ChangelogEntry {
  readonly version = input.required<string>();
  readonly entry = input.required<ChangelogText>();
}
