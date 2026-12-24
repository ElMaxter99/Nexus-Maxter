import { Component, input, model } from '@angular/core';

let created = 0;

@Component({
  selector: 'nx-segments',
  template: `
    <fieldset class="segments" [attr.aria-label]="label()" [disabled]="disabled()">
      @for (option of options(); track option.value) {
        <label class="segment">
          <input
            type="radio"
            [name]="name"
            [value]="option.value"
            [checked]="option.value === value()"
            (change)="value.set(option.value)"
          />
          {{ option.label }}
        </label>
      }
    </fieldset>
  `,
})
export class Segments<Value extends string> {
  protected readonly name = `segments-${++created}`;
  readonly label = input.required<string>();
  readonly options = input.required<readonly { value: Value; label: string }[]>();
  readonly value = model.required<Value>();
  readonly disabled = input(false);
}
