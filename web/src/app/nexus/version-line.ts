import { Component, input } from '@angular/core';
import { displayName, plural, relativeTime } from '../core/text';
import { Badge } from '../ui/badge';
import type { VersionRow } from './nexus';

@Component({
  selector: 'nx-version-line',
  imports: [Badge],
  template: `
    <span class="version-line-text">
      <strong class="label-main">{{ row().version }}</strong>
      <span class="label-sub">{{ day(row().publishedAt) }}</span>
      @if (row().changes) {
        <span class="label-sub">{{ plural(row().changes, 'cambio', 'cambios') }}</span>
      }
    </span>
    @if (row().badge; as badge) {
      <nx-badge [kind]="badge.kind" [icon]="badge.icon">{{ badge.text }}</nx-badge>
    }
  `,
})
export class VersionLine {
  readonly row = input.required<VersionRow>();
  protected readonly plural = plural;
  protected readonly day = (value: string) => displayName(relativeTime(value));
}
