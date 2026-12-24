import { Component, input } from '@angular/core';

@Component({
  selector: 'nx-environment-tag',
  template: `<span class="environment" [class.pro]="name() === 'pro'">{{ name().toUpperCase() }}</span>`,
})
export class EnvironmentTag {
  readonly name = input.required<'pre' | 'pro'>();
}
