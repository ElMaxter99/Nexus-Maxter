import { booleanAttribute, Component, input, model } from '@angular/core';

@Component({
  selector: 'nx-toggle',
  template: `
    <button
      class="toggle"
      type="button"
      role="switch"
      [attr.aria-checked]="checked()"
      [disabled]="disabled()"
      (click)="checked.set(!checked())"
    >
      <span [class.visually-hidden]="bare()">{{ label() }}</span>
      <span class="switch"></span>
    </button>
  `,
})
export class Toggle {
  readonly label = input.required<string>();
  readonly checked = model.required<boolean>();
  readonly disabled = input(false);
  /** The label is only read aloud, because it is already on screen. */
  readonly bare = input(false, { transform: booleanAttribute });
}
