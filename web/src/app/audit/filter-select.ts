import { Component, input, model } from '@angular/core';
import { Icon } from '../ui/icon';
import type { Option } from '../ui/select-field';

@Component({
  selector: 'nx-filter-select',
  imports: [Icon],
  template: `
    <select
      #box
      class="input"
      [class.chosen]="value() !== options()[0]?.value"
      [attr.aria-label]="label()"
      (change)="value.set(box.value)"
    >
      @for (option of options(); track option.value) {
        <option [value]="option.value" [selected]="option.value === value()">
          {{ option.label }}
        </option>
      }
    </select>
    <nx-icon name="download" [size]="18" [weight]="2" />
  `,
})
export class FilterSelect {
  readonly label = input.required<string>();
  /** The first one does not filter. */
  readonly options = input.required<readonly Option[]>();
  readonly value = model.required<string>();
}
