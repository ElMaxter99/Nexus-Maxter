import { Component, computed, input } from '@angular/core';

@Component({
  selector: 'nx-initials',
  template: `{{ letters() }}`,
  host: { class: 'initials', 'aria-hidden': 'true' },
})
export class Initials {
  readonly name = input.required<string>();
  protected readonly letters = computed(() =>
    this.name()
      .split(/\s+/)
      .slice(0, 2)
      .map((word) => [...word][0] ?? '')
      .join('')
      .toUpperCase(),
  );
}
