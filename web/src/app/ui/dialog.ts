import {
  afterNextRender,
  Component,
  DestroyRef,
  type ElementRef,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';
import { rememberFocus } from '../core/focus';

@Component({
  selector: 'nx-dialog',
  template: `
    <dialog #dialog class="dialog" [attr.aria-label]="label()" (cancel)="dismiss($event)">
      <ng-content />
    </dialog>
  `,
})
export class Dialog {
  readonly label = input.required<string>();
  readonly closed = output<void>();
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    inject(DestroyRef).onDestroy(rememberFocus());
    afterNextRender(() => this.dialog().nativeElement.showModal());
  }

  protected dismiss(event: Event) {
    event.preventDefault();
    this.closed.emit();
  }
}
