import { Component, computed, input } from '@angular/core';
import { type IconName, icons } from './icons';

@Component({
  selector: 'nx-icon',
  template: `
    <svg
      aria-hidden="true"
      class="icon"
      [class.spinner]="name() === 'spinner'"
      [attr.width]="size()"
      [attr.height]="size()"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      [attr.stroke-width]="weight()"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path [attr.d]="path()" />
    </svg>
  `,
})
export class Icon {
  readonly name = input.required<IconName>();
  readonly size = input(20);
  readonly weight = input(1.75);
  protected readonly path = computed(() => icons[this.name()]);
}
