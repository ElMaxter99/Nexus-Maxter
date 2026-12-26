import { Component, type ElementRef, input, model, viewChild } from '@angular/core';

let created = 0;

@Component({
  selector: 'nx-text-box',
  template: `
    <span class="counted">
      <label class="label" [for]="id">{{ label() }}</label>
      <span class="count">{{ value().length }}/{{ maxLength() }}</span>
    </span>
    @if (rows(); as rows) {
      <textarea
        #box
        class="input area"
        [id]="id"
        [rows]="rows"
        [value]="value()"
        [disabled]="disabled()"
        [attr.maxlength]="maxLength()"
        [attr.aria-invalid]="error() ? true : null"
        [attr.aria-describedby]="error() ? id + '-error' : null"
        (input)="value.set(box.value)"
      ></textarea>
    } @else {
      <input
        #line
        class="input"
        autocomplete="off"
        [id]="id"
        [value]="value()"
        [disabled]="disabled()"
        [attr.maxlength]="maxLength()"
        (input)="value.set(line.value)"
      />
    }
    <span [id]="id + '-error'" class="field-error" role="alert" [hidden]="!error()">{{
      error()
    }}</span>
    @if (fields().length) {
      <div class="mentions" role="group" aria-label="Insertar dato">
        @for (field of fields(); track field) {
          <button
            class="mention mono"
            type="button"
            [disabled]="disabled()"
            (click)="insert('{' + field + '}')"
          >
            {{ '{' + field + '}' }}
          </button>
        }
      </div>
    }
  `,
})
export class TextBox {
  protected readonly id = `text-box-${++created}`;
  readonly label = input.required<string>();
  readonly value = model.required<string>();
  readonly maxLength = input.required<number>();
  /** Without rows it is a single line. */
  readonly rows = input<number>();
  readonly error = input<string>();
  readonly disabled = input(false);
  readonly fields = input<readonly string[]>([]);
  private readonly box = viewChild<ElementRef<HTMLTextAreaElement>>('box');

  protected insert(mention: string) {
    const box = this.box()?.nativeElement;
    if (!box || box.value.length + mention.length > this.maxLength()) return;
    box.setRangeText(mention, box.selectionStart, box.selectionEnd, 'end');
    this.value.set(box.value);
    box.focus();
  }
}
