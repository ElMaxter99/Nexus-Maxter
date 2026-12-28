import { Component, computed, input } from '@angular/core';
import { displayName } from '../core/text';
import { Icon } from '../ui/icon';
import { howNames } from './journey';

/** Who did it: somebody, or Nexus because it was scheduled. */
@Component({
  selector: 'nx-how',
  imports: [Icon],
  template: `
    @let automatic = scheduled();
    @if (automatic !== null) {
      <span class="how" [class.scheduled]="automatic">
        <nx-icon [name]="automatic ? 'clock' : 'user'" [size]="15" [weight]="2" />
        <span>{{ text() }}</span>
      </span>
    }
  `,
})
export class HowDone {
  readonly scheduled = input.required<boolean | null>();
  readonly author = input<string | null>(null);
  protected readonly text = computed(() => {
    const author = this.author();
    if (this.scheduled()) return `${howNames.scheduled} · Sistema`;
    return author ? `${howNames.hand} · ${displayName(author)}` : howNames.hand;
  });
}
