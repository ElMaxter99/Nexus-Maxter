import { Component, input, model } from '@angular/core';

export type VersionOption<Value extends string> = { value: Value; label: string; version: string };

let created = 0;

@Component({
  selector: 'nx-version-choice',
  template: `
    <fieldset class="segments" aria-label="Versión" [disabled]="disabled()">
      @for (option of options(); track option.value) {
        <label class="segment version-option">
          <input
            type="radio"
            [name]="name"
            [value]="option.value"
            [checked]="option.value === value()"
            (change)="value.set(option.value)"
          />
          <span>{{ option.label }}</span>
          <strong>{{ option.version }}</strong>
        </label>
      }
    </fieldset>
  `,
})
export class VersionChoice<Value extends string> {
  protected readonly name = `version-choice-${++created}`;
  readonly options = input.required<readonly VersionOption<Value>[]>();
  readonly value = model.required<Value>();
  readonly disabled = input(false);
}
