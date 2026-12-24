import { Component, input, model } from '@angular/core';

export type Option<Value extends string = string> = { value: Value; label: string };

let created = 0;

@Component({
  selector: 'nx-select-field',
  template: `
    <label class="label" [for]="id">{{ label() }}</label>
    <select #box class="input" [id]="id" [disabled]="disabled()" (change)="choose(box)">
      @for (option of options(); track option.value) {
        <option [value]="option.value" [selected]="option.value === value()">
          {{ option.label }}
        </option>
      }
    </select>
  `,
})
export class SelectField<Value extends string> {
  protected readonly id = `select-${++created}`;
  readonly label = input.required<string>();
  readonly options = input.required<readonly Option<Value>[]>();
  readonly value = model.required<Value>();
  readonly disabled = input(false);

  protected choose({ selectedIndex }: HTMLSelectElement) {
    const option = this.options()[selectedIndex];
    if (option) this.value.set(option.value);
  }
}
