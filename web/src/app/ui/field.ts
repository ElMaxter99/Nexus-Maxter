import {
  afterNextRender,
  Component,
  computed,
  type ElementRef,
  effect,
  Injector,
  inject,
  input,
  model,
  signal,
  viewChild,
} from '@angular/core';
import { Icon } from './icon';

const CODE_LENGTH = 6;

let created = 0;

@Component({
  selector: 'nx-field',
  imports: [Icon],
  template: `
    <label class="label" [for]="id">{{ label() }}</label>
    <span class="control">
      <input
        #box
        class="input"
        [class.mono]="mono()"
        [class.code]="kind() === 'code'"
        [class.revealable]="kind() === 'password'"
        [id]="id"
        [type]="type()"
        [value]="value()"
        (input)="read($any($event.target))"
        [disabled]="disabled()"
        [attr.autofocus]="focused() ? '' : null"
        [attr.name]="name()"
        [attr.placeholder]="placeholder() ?? (kind() === 'code' ? '000000' : null)"
        [attr.autocomplete]="autocomplete() ?? (kind() === 'code' ? 'one-time-code' : 'off')"
        [attr.inputmode]="numeric() || kind() === 'code' ? 'numeric' : null"
        [attr.maxlength]="kind() === 'code' ? 7 : maxLength()"
        [attr.aria-invalid]="error() ? true : null"
        [attr.aria-describedby]="error() ? id + '-error' : null"
        autocapitalize="none"
        autocorrect="off"
        spellcheck="false"
      />
      @if (kind() === 'password') {
        <button
          class="icon-button reveal"
          type="button"
          [attr.aria-label]="'Mostrar ' + label().toLowerCase()"
          [attr.aria-pressed]="revealed()"
          (click)="revealed.set(!revealed())"
        >
          <nx-icon name="eye" />
        </button>
      }
    </span>
    <span [id]="id + '-error'" class="field-error" role="alert" [hidden]="!error()">{{
      error()
    }}</span>
  `,
})
export class Field {
  protected readonly id = `field-${++created}`;
  protected readonly revealed = signal(false);

  readonly label = input.required<string>();
  readonly value = model('');
  readonly kind = input<'text' | 'email' | 'password' | 'code' | 'date' | 'time'>('text');
  readonly name = input<string>();
  readonly error = input<string>();
  readonly placeholder = input<string>();
  readonly autocomplete = input<string>();
  readonly disabled = input(false);
  readonly focused = input(false);
  readonly mono = input(false);
  readonly numeric = input(false);
  readonly maxLength = input<number>();

  private readonly injector = inject(Injector);
  private readonly box = viewChild.required<ElementRef<HTMLInputElement>>('box');

  protected readonly type = computed(() => {
    if (this.kind() === 'password') return this.revealed() ? 'text' : 'password';
    const kind = this.kind();
    return kind === 'code' ? 'text' : kind;
  });

  private submittedCode = '';

  constructor() {
    effect(() => {
      if (this.kind() === 'code' && this.error() && !this.disabled())
        this.box().nativeElement.select();
    });
  }

  protected read(element: HTMLInputElement) {
    const digitsOnly = this.kind() === 'code' || this.numeric();
    const value = digitsOnly ? element.value.replace(/\D/g, '') : element.value;
    element.value = this.kind() === 'code' ? value.slice(0, CODE_LENGTH) : value;
    this.value.set(element.value);
    if (this.kind() === 'code' && element.value.length === CODE_LENGTH)
      afterNextRender(() => this.submitCode(), { injector: this.injector });
  }

  private submitCode() {
    const { value, form } = this.box().nativeElement;
    const button = form?.querySelector<HTMLButtonElement>('button[type=submit]');
    if (value.length < CODE_LENGTH || value === this.submittedCode || !button || button.disabled)
      return;
    this.submittedCode = value;
    button.click();
  }
}
